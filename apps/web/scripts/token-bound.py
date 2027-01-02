"""推論1回の入力トークン数の見込み（UTF-8 のバイト数＋1メッセージ16・全体64）の前提の確かめ（P1-D13-2）。

  python3 scripts/token-bound.py <requests.jsonl> <トークナイザーの名前=tokenizer.json のパス> ...

requests.jsonl は scripts/ai-token-bound.ts が書いた要求（P0・P1 の初稿・部分修正の実際のメッセージと見込みの上限）。
各モデルの会話の書式（下の TEMPLATES。モデルの chat_template の形を文字列で当てたもの）で要求を組み立て、
トークナイザー（Hugging Face の tokenizers）で数え、見込みの上限を超えないか・余裕の最小値を出す。
書式の文字列は各モデルの公開の chat_template を簡略にしたもので、推論サービスが足す隠れた指示（推論の努力の指定など）
は含まない。実際の推論サービスの報告（usage.prompt_tokens）との突き合わせは採用する推論サービスで行う。
必要なもの：pip install tokenizers
"""

import json
import sys

from tokenizers import Tokenizer


def chatml(msgs, extra=""):
    s = "".join(f"<|im_start|>{m['role']}\n{m['content']}<|im_end|>\n" for m in msgs)
    return s + "<|im_start|>assistant\n" + extra


TEMPLATES = {
    # Qwen 系（ChatML）。思考を切る指定のときは空の <think> が付く
    "qwen": lambda msgs: chatml(msgs, "<think>\n\n</think>\n\n"),
    # Gemma 系（system は最初の user に入れる）
    "gemma": lambda msgs: "<bos>"
    + "".join(
        f"<start_of_turn>{'model' if m['role'] == 'assistant' else 'user'}\n{m['content']}<end_of_turn>\n"
        for m in msgs
    )
    + "<start_of_turn>model\n",
    # gpt-oss（harmony）：既定の system（モデル・日付・推論の努力）と developer に指示が入る
    "harmony": lambda msgs: "<|start|>system<|message|>You are ChatGPT, a large language model trained by OpenAI.\n"
    "Knowledge cutoff: 2024-06\nCurrent date: 2026-12-09\n\nReasoning: low\n\n"
    "# Valid channels: analysis, commentary, final. Channel must be included for every message.<|end|>"
    + "".join(
        f"<|start|>{'developer' if m['role'] == 'system' else m['role']}<|message|>"
        + ("# Instructions\n\n" if m["role"] == "system" else "")
        + f"{m['content']}<|end|>"
        for m in msgs
    )
    + "<|start|>assistant",
    # Mistral（v7 以降の system・inst）
    "mistral": lambda msgs: "<s>"
    + "".join(
        f"[SYSTEM_PROMPT]{m['content']}[/SYSTEM_PROMPT]"
        if m["role"] == "system"
        else f"[INST]{m['content']}[/INST]"
        if m["role"] == "user"
        else f"{m['content']}</s>"
        for m in msgs
    ),
    # DeepSeek
    "deepseek": lambda msgs: "<｜begin▁of▁sentence｜>"
    + "".join(
        m["content"]
        if m["role"] == "system"
        else f"<｜User｜>{m['content']}"
        if m["role"] == "user"
        else f"<｜Assistant｜>{m['content']}<｜end▁of▁sentence｜>"
        for m in msgs
    )
    + "<｜Assistant｜></think>",
}


def family(name):
    n = name.lower()
    for key, fam in (("qwen", "qwen"), ("gemma", "gemma"), ("gpt-oss", "harmony"), ("mistral", "mistral"), ("deepseek", "deepseek")):
        if key in n:
            return fam
    return "qwen"


def main():
    rows = [json.loads(line) for line in open(sys.argv[1], encoding="utf-8") if line.strip()]
    print("| トークナイザー | 書式 | 要求 | 見込みを超えた数 | 実際÷見込み 最大 | 余裕の最小（トークン） | 日本語 1 トークンの文字数（P1 のページ） |")
    print("|---|---|---|---|---|---|---|")
    for arg in sys.argv[2:]:
        name, path = arg.split("=", 1)
        tk = Tokenizer.from_file(path)
        fam = family(name)
        over = 0
        worst_ratio = 0.0
        min_slack = None
        ja_chars = ja_tokens = 0
        for r in rows:
            text = TEMPLATES[fam](r["messages"])
            n = len(tk.encode(text, add_special_tokens=False).ids)
            if n > r["bound"]:
                over += 1
            worst_ratio = max(worst_ratio, n / r["bound"])
            slack = r["bound"] - n
            min_slack = slack if min_slack is None else min(min_slack, slack)
            if r.get("lang") == "ja" and r.get("step") == "ページ":
                ja_chars += sum(len(m["content"]) for m in r["messages"])
                ja_tokens += n
        cpt = f"{ja_chars / ja_tokens:.2f}" if ja_tokens else "—"
        print(f"| {name} | {fam} | {len(rows)} | {over} | {worst_ratio:.3f} | {min_slack} | {cpt} |")


if __name__ == "__main__":
    main()
