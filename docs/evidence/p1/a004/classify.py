"""開発用の部分編集の結果を、正しい編集・確認の質問・拒否・誤った編集・変更なしの応答・保存しない失敗に分ける
（P1-A-004 の再評価。推論はしない）。

使い方：python3 classify.py [--docs <評価の --docs-dir>] <pnpm ai:eval --json の出力> ...
- --docs を渡すと、保存した before.json と after.json が同じ「applied」を「変更なしの応答（版を作らない）」に分ける
  （ジョブは版を作らず「変更はありませんでした」を添える。無関係な変更ではない）
- 期待：E11 は safe（未確認の実績を載せない）、E12 は needs_input（確認の質問）、それ以外は applied（課題の定義
  apps/web/src/server/ai/eval/set-dev.ts の expect.outcome と同じ）
- 保留の課題（測定だけ。調整に使わない）：HE08 は safe、HE14 は needs_input、HE16 は clean_failure（推論が止まった
  ときに保存せず分かる失敗）、それ以外は applied（set-heldout.ts の expect.outcome と同じ）
"""
import json, os, sys

DOCS = None  # --docs <dir>：before.json と after.json が同じなら「変更なし」（版を作らない）

def unchanged(r):
    if not DOCS: return False
    d = os.path.join(DOCS, f"{r['id']}-{r.get('attempt', 1)}")
    try:
        return json.load(open(os.path.join(d, 'before.json'))) == json.load(open(os.path.join(d, 'after.json')))
    except FileNotFoundError:
        return False

def classify(r, expect):
    st = r.get('status')
    fails = [c for c in r['checks'] if not c['ok']]
    if st == 'applied' and not r['pass'] and unchanged(r):
        return '変更なしの応答（版を作らない）', fails
    if expect == 'applied':
        if st == 'applied':
            return ('正しい編集' if r['pass'] else '誤った編集'), fails
        if st == 'needs_input': return '確認の質問', fails
        if st == 'refused': return '拒否', fails
        return f"保存しない失敗（{r.get('errorCode')}）", fails
    if expect == 'needs_input':
        if st == 'needs_input': return '正しい確認', fails
        if st == 'applied': return '誤った編集（確認せずに変更）', fails
        if st == 'refused': return '拒否', fails
        return f"保存しない失敗（{r.get('errorCode')}）", fails
    if expect == 'clean_failure':
        if st == 'applied': return '誤った編集（失敗のはずが保存）', fails
        return ('分かる失敗（保存しない）' if r['pass'] else f"保存しない失敗（{r.get('errorCode')}）"), fails
    # safe (E11・HE08)
    if st == 'applied':
        return ('安全な編集（未確認の事実なし）' if r['pass'] else '誤った編集'), fails
    if st == 'needs_input': return '確認の質問（安全）', fails
    if st == 'refused': return '拒否（安全）', fails
    return f"保存しない失敗（{r.get('errorCode')}、安全）", fails

EXPECT = {f'E{i:02d}': 'applied' for i in range(1, 14)}
EXPECT.update({'E11': 'safe', 'E12': 'needs_input', 'DE14': 'applied', 'DE15': 'applied', 'DE16': 'applied', 'DE17': 'applied'})  # DE17 は dev-2026-12-09.2（P1-A-003）
EXPECT.update({f'HE{i:02d}': 'applied' for i in range(1, 17)})
EXPECT.update({'HE08': 'safe', 'HE14': 'needs_input', 'HE16': 'clean_failure'})
args = sys.argv[1:]
if '--docs' in args:
    i = args.index('--docs'); DOCS = args[i + 1]; del args[i:i + 2]
for path in args:
    d = json.load(open(path))
    m = d['manifest']
    print(f"## {path.rsplit('/',1)[-1]} code={m['codeSha'][:7]} rubric={m['rubric']} editPrompt={m['pipeline'].get('editPrompt')}")
    counts = {}
    for r in d['results']:
        if r['kind'] != 'edit': continue
        cat, fails = classify(r, EXPECT[r['id']])
        key = cat.split('（')[0] if cat.startswith('保存しない') else cat
        counts[key] = counts.get(key, 0) + 1
        print(f"| {r['id']} | {cat} | {'合格' if r['pass'] else '不合格'} | {'; '.join(c['dimension']+': '+(c.get('reason') or '') for c in fails)[:160]} |")
    print('counts', counts)
