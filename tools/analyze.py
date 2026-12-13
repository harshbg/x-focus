#!/usr/bin/env python3
"""Analyse an X Focus data export ("Copy my data for Claude" in settings).

Usage: python3 tools/analyze.py export.txt

Reads the experiment trials and the daily analytics, and prints:
- how each kind of check-in card is doing, with uncertainty
- how check-ins ended, which cards worked, and when
- whether the effect is fading (novelty) and how usage has moved
- how much longer the experiment needs to separate the leaders

Standard library only.
"""
import json
import math
import random
import sys
from collections import defaultdict
from datetime import date, timedelta

ARMS = [
    ("plain", "No card"),
    ("mirror", "Patterns"),
    ("wins", "Progress"),
    ("cost", "Cost"),
]
ARM_NAME = dict(ARMS)
TEST_DAYS, MIN_PER_ARM, ENOUGH_PER_ARM = 21, 25, 60
Z90 = 1.645


def load(path):
    text = open(path, encoding="utf-8").read()
    start = text.find("{")
    if start < 0:
        sys.exit("No data found: paste the whole text the button copied.")
    return json.loads(text[start:])


def d(key):
    y, m, dd = (int(x) for x in key.split("-"))
    return date(y, m, dd)


def wilson(s, n, z=Z90):
    if not n:
        return 0.0, 1.0
    p = s / n
    den = 1 + z * z / n
    c = p + z * z / (2 * n)
    m = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n))
    return max(0.0, (c - m) / den), min(1.0, (c + m) / den)


def pct(x):
    return f"{round(x * 100)}%"


def mins(sec):
    m = round(sec / 60)
    return f"{m} min" if m < 60 else f"{m // 60} h {m % 60} min"


def table(rows, header):
    widths = [max(len(str(r[i])) for r in rows + [header]) for i in range(len(header))]
    line = lambda r: "  ".join(str(c).ljust(widths[i]) if i == 0 else str(c).rjust(widths[i]) for i, c in enumerate(r))
    out = [line(header), line(["-" * w for w in widths])]
    out += [line(r) for r in rows]
    return "\n".join(out)


def part_of_day(minute):
    return "morning" if minute < 720 else "afternoon" if minute < 1020 else "evening" if minute < 1260 else "night"


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    data = load(sys.argv[1])
    state = data.get("state") or {}
    stats = data.get("stats") or {}
    days = stats.get("days") or {}
    exp = stats.get("exp") or {}
    trials = [t for t in exp.get("trials") or [] if isinstance(t, dict)]
    today = d(state["day"]) if state.get("day") else date.today()
    rng = random.Random(7)

    print(f"X Focus {data.get('version', '?')} export, {data.get('exported', '')}")
    print(f"Daily limit: {state.get('limitMin')} min\n")

    # ---------------------------------------------------------------- experiment
    print("=" * 72)
    print("EXPERIMENT: which check-in works best")
    print("=" * 72)
    if not trials:
        print("No check-ins recorded yet.")
    start = d(exp["start"]) if exp.get("start") else today
    running = (today - start).days
    resolved = [t for t in trials if isinstance(t.get("stop"), bool)]
    pending = [t for t in trials if not isinstance(t.get("stop"), bool)]
    print(f"Started {start}, day {running + 1}. {len(trials)} check-ins, {len(resolved)} with a known outcome"
          f" ({len(pending)} still open).")

    res = {}
    for arm, _ in ARMS:
        ts = [t for t in resolved if t.get("arm") == arm]
        s = sum(1 for t in ts if t["stop"])
        goes = [t for t in ts if t.get("ans") == "go"]
        res[arm] = {
            "n": len(ts), "s": s, "rate": s / len(ts) if ts else 0.0,
            "after": sum(t.get("after", 0) for t in goes) / len(goes) if goes else None,
            "goes": len(goes),
        }
    min_n = min(r["n"] for r in res.values()) if res else 0
    phase = "doubling down" if (running >= TEST_DAYS and min_n >= MIN_PER_ARM) or min_n >= ENOUGH_PER_ARM else "testing equally"
    print(f"Phase: {phase} (equal testing runs until day {TEST_DAYS} and {MIN_PER_ARM} measured check-ins per version;"
          f" fewest so far: {min_n}).\n")

    # Bayesian comparison: Beta(1+s, 1+f) per arm.
    draws = 20000
    best = defaultdict(int)
    beats_plain = defaultdict(int)
    for _ in range(draws):
        sample = {a: rng.betavariate(1 + r["s"], 1 + r["n"] - r["s"]) for a, r in res.items()}
        best[max(sample, key=sample.get)] += 1
        for a in sample:
            if a != "plain" and sample[a] > sample["plain"]:
                beats_plain[a] += 1

    rows = []
    for arm, name in sorted(ARMS, key=lambda x: -best[x[0]]):
        r = res[arm]
        lo, hi = wilson(r["s"], r["n"])
        rows.append([
            name, r["n"], f"{r['s']}", pct(r["rate"]) if r["n"] else "-", f"{pct(lo)}-{pct(hi)}" if r["n"] else "-",
            pct(best[arm] / draws), "-" if arm == "plain" else pct(beats_plain[arm] / draws),
            f"{r['after'] / 60:.1f}" if r["after"] is not None else "-",
        ])
    print(table(rows, ["Card", "Measured", "Worked", "Rate", "90% range", "P(best)", "P(beats no card)", "Min after Keep going"]))
    print("\nWorked = tapped \"I'm done\", or left X before the next check-in.")

    # How check-ins ended.
    print("\nHow check-ins ended")
    kinds = [("done", "I'm done"), ("left", "Left during check-in"), ("go_stop", "Keep going, then left"),
             ("go_more", "Keep going, reached next"), ("open", "Still open")]
    counts = {arm: defaultdict(int) for arm, _ in ARMS}
    for t in trials:
        arm = t.get("arm")
        if arm not in counts:
            continue
        ans, stop = t.get("ans"), t.get("stop")
        k = ("open" if not isinstance(stop, bool) else "done" if ans == "done" else "left" if ans == "left"
             else "go_stop" if stop else "go_more")
        counts[arm][k] += 1
    print(table([[ARM_NAME[a]] + [counts[a][k] for k, _ in kinds] for a, _ in ARMS], ["Card"] + [n for _, n in kinds]))

    # Individual cards.
    by_card = defaultdict(lambda: [0, 0])
    for t in resolved:
        if t.get("id"):
            by_card[t["id"]][0] += 1
            by_card[t["id"]][1] += 1 if t["stop"] else 0
    if by_card:
        print("\nIndividual cards (shown 3+ times)")
        rows = [[k, n, s, pct(s / n)] for k, (n, s) in sorted(by_card.items(), key=lambda kv: -kv[1][1] / kv[1][0]) if n >= 3]
        print(table(rows, ["Card", "Measured", "Worked", "Rate"]) if rows else "  none yet")

    # When.
    print("\nBy time of day (all cards)")
    tod = defaultdict(lambda: defaultdict(lambda: [0, 0]))
    for t in resolved:
        p = part_of_day(t.get("m", 0))
        for key in (t.get("arm"), "all"):
            tod[p][key][0] += 1
            tod[p][key][1] += 1 if t["stop"] else 0
    rows = []
    for p in ("morning", "afternoon", "evening", "night"):
        a = tod[p]["all"]
        if a[0]:
            rows.append([p, a[0], pct(a[1] / a[0])] + [f"{pct(tod[p][arm][1] / tod[p][arm][0])} ({tod[p][arm][0]})" if tod[p][arm][0] else "-" for arm, _ in ARMS])
    print(table(rows, ["Part of day", "Measured", "Worked"] + [n for _, n in ARMS]) if rows else "  none yet")

    # First check-in of a visit vs later ones.
    visits = defaultdict(list)
    for t in resolved:
        visits[(t.get("d"), t.get("s"))].append(t)
    first, later = [0, 0], [0, 0]
    for ts in visits.values():
        for i, t in enumerate(sorted(ts, key=lambda x: x.get("n", 0))):
            bucket = first if i == 0 else later
            bucket[0] += 1
            bucket[1] += 1 if t["stop"] else 0
    print("\nFirst check-in of a visit vs later ones")
    print(table([["First", first[0], pct(first[1] / first[0]) if first[0] else "-"],
                 ["Second or later", later[0], pct(later[1] / later[0]) if later[0] else "-"]], ["Check-in", "Measured", "Worked"]))

    # Novelty: week by week.
    weeks = defaultdict(lambda: defaultdict(lambda: [0, 0]))
    for t in resolved:
        if not t.get("d"):
            continue
        w = (d(t["d"]) - start).days // 7 + 1
        for key in (t.get("arm"), "all"):
            weeks[w][key][0] += 1
            weeks[w][key][1] += 1 if t["stop"] else 0
    if weeks:
        print("\nWeek by week (is any card wearing off?)")
        rows = [[f"Week {w}", weeks[w]["all"][0], pct(weeks[w]["all"][1] / weeks[w]["all"][0])] +
                [f"{pct(weeks[w][a][1] / weeks[w][a][0])} ({weeks[w][a][0]})" if weeks[w][a][0] else "-" for a, _ in ARMS]
                for w in sorted(weeks)]
        print(table(rows, ["Week", "Measured", "Worked"] + [n for _, n in ARMS]))

    # How much longer.
    ranked = sorted((a for a, _ in ARMS if res[a]["n"]), key=lambda a: -res[a]["rate"])
    if len(ranked) >= 2:
        p1, p2 = res[ranked[0]]["rate"], res[ranked[1]]["rate"]
        gap = p1 - p2
        print("\nHow much longer")
        if gap < 0.02:
            print(f"  {ARM_NAME[ranked[0]]} and {ARM_NAME[ranked[1]]} are level so far; it will take many more check-ins to separate them.")
        else:
            need = math.ceil((Z90 + 0.84) ** 2 * (p1 * (1 - p1) + p2 * (1 - p2)) / gap ** 2)
            have = min(res[ranked[0]]["n"], res[ranked[1]]["n"])
            per_day = len(trials) / max(1, running + 1) / len(ARMS)
            more = max(0, need - have)
            eta = f", about {math.ceil(more / per_day)} more days at your pace" if more and per_day else ""
            print(f"  If the gap between {ARM_NAME[ranked[0]]} ({pct(p1)}) and {ARM_NAME[ranked[1]]} ({pct(p2)}) is real, telling them apart"
                  f" reliably takes about {need} measured check-ins each; the smaller of the two has {have}{eta}.")

    # ---------------------------------------------------------------- usage
    print("\n" + "=" * 72)
    print("USAGE")
    print("=" * 72)
    hist = state.get("hist") or {}
    keys = sorted(set(days) | set(hist))
    rows = []
    for k in keys:
        dd = days.get(k) or {}
        h = dd.get("h") or []
        total = hist.get(k, {}).get("u") if k in hist else sum(h)
        if k == state.get("day"):
            total = state.get("usedSec", total)
        exts = hist.get(k, {}).get("x", len(dd.get("ext") or []))
        ci = dd.get("ci") or {}
        day_trials = [t for t in trials if t.get("d") == k]
        rows.append([k, d(k).strftime("%a"), round((total or 0) / 60), dd.get("appOpens") or dd.get("opens") or "-",
                     dd.get("seen", "-"), len(day_trials) or "-", ci.get("done", "-") if dd else "-", exts,
                     f"{dd['lock'] // 60}:{dd['lock'] % 60:02d}" if isinstance(dd.get("lock"), int) and dd["lock"] >= 0 else "-"])
    print(table(rows, ["Day", "", "Minutes", "Opened", "Posts seen", "Check-ins", "I'm done", "Extra time", "Limit hit"]))

    def avg_minutes(ks):
        vals = []
        for k in ks:
            if k in hist:
                vals.append(hist[k].get("u", 0))
            elif k in days:
                vals.append(sum(days[k].get("h") or []))
        return (sum(vals) / len(vals) / 60, len(vals)) if vals else (None, 0)

    before = [k for k in keys if d(k) < start]
    during = [k for k in keys if start <= d(k) < today]
    b, nb = avg_minutes(before)
    a, na = avg_minutes(during)
    print()
    if b is not None and a is not None:
        change = (a / b - 1) * 100 if b else 0
        print(f"Average a day before the experiment: {b:.0f} min ({nb} days). During it, full days only: {a:.0f} min ({na} days),"
              f" {abs(change):.0f}% {'less' if change < 0 else 'more'}.")
    elif a is not None:
        print(f"Average a day during the experiment (full days): {a:.0f} min over {na} days. No earlier days to compare with.")

    # Feeds and hours over the experiment.
    tab = defaultdict(float)
    hours = [0.0] * 24
    seen = sec_with_seen = 0
    for k in during + ([state["day"]] if state.get("day") in days else []):
        dd = days.get(k) or {}
        for t, v in (dd.get("tab") or {}).items():
            tab[t] += v
        for i, v in enumerate(dd.get("h") or []):
            hours[i] += v
        for s in dd.get("s") or []:
            if len(s) >= 3 and s[2]:
                seen += s[2]
                sec_with_seen += s[1]
    total_tab = sum(tab.values())
    if total_tab:
        names = {"f": "For you", "g": "Following", "l": state.get("listName") or "List", "t": "Other Home tabs", "p": "Single posts",
                 "n": "Notifications", "s": "Search", "m": "Chat", "u": "Profiles and other"}
        print("Where the time went: " + ", ".join(f"{names.get(k, k)} {pct(v / total_tab)}" for k, v in sorted(tab.items(), key=lambda kv: -kv[1])))
    if sum(hours):
        top = sorted(range(24), key=lambda i: -hours[i])[:3]
        print("Heaviest hours: " + ", ".join(f"{i}:00 ({mins(hours[i])})" for i in top))
    if sec_with_seen:
        print(f"Scrolling pace: {seen / (sec_with_seen / 60):.1f} posts a minute on average.")


if __name__ == "__main__":
    main()
