"""Minimal OpenAI-compatible /v1/chat/completions server for local CPU evaluation (P1, local real-model).

- Renders the chat with the GGUF's own chat template (tokenizer.chat_template) with enable_thinking=False
  (Qwen3's documented hard switch), so no prompt text is changed for the model.
- response_format {"type":"json_object"} -> generic JSON grammar (like guided JSON in vLLM).
- Reports usage.prompt_tokens / completion_tokens from the actual tokenizer and an `id` per request.
Usage: venv/bin/python local-llm-serve.py MODEL.gguf PORT [n_ctx]
Tested with llama-cpp-python 0.3.38 and Jinja2 3.1.6 (pip install llama-cpp-python==0.3.38 jinja2==3.1.6).
Evaluation tooling only: binds to 127.0.0.1, one request at a time, no authentication. Not for production serving.
"""
import json
import sys
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Lock

import jinja2
from llama_cpp import Llama, LlamaGrammar
from llama_cpp.llama_grammar import JSON_GBNF

model_path = sys.argv[1]
port = int(sys.argv[2])
n_ctx = int(sys.argv[3]) if len(sys.argv) > 3 else 16384
llm = Llama(model_path=model_path, n_ctx=n_ctx, n_threads=4, verbose=False)
template_src = llm.metadata.get("tokenizer.chat_template")
env = jinja2.Environment(loader=jinja2.BaseLoader(), trim_blocks=True, lstrip_blocks=True)
env.globals["raise_exception"] = lambda m: (_ for _ in ()).throw(Exception(m))
template = env.from_string(template_src)
json_grammar = LlamaGrammar.from_string(JSON_GBNF, verbose=False)
lock = Lock()
MODEL_NAME = model_path.rsplit("/", 1)[-1]


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def do_POST(self):
        if not self.path.endswith("/chat/completions"):
            self.send_response(404)
            self.end_headers()
            return
        body = json.loads(self.rfile.read(int(self.headers["content-length"])))
        prompt = template.render(
            messages=body["messages"], add_generation_prompt=True, enable_thinking=False
        )
        rf = (body.get("response_format") or {}).get("type")
        t0 = time.time()
        with lock:
            prompt_tokens = len(llm.tokenize(prompt.encode("utf-8"), add_bos=False, special=True))
            if prompt_tokens + body.get("max_tokens", 2048) > n_ctx:
                self.send_response(400)
                self.send_header("content-type", "application/json")
                self.end_headers()
                self.wfile.write(json.dumps({"error": {"message": "context length exceeded"}}).encode())
                return
            out = llm.create_completion(
                prompt=prompt,
                max_tokens=body.get("max_tokens", 2048),
                temperature=body.get("temperature", 0.2),
                grammar=json_grammar if rf in ("json_object", "json_schema") else None,
            )
        text = out["choices"][0]["text"]
        res = {
            "id": "local-" + uuid.uuid4().hex,
            "object": "chat.completion",
            "model": MODEL_NAME,
            "choices": [
                {
                    "index": 0,
                    "message": {"role": "assistant", "content": text},
                    "finish_reason": out["choices"][0].get("finish_reason"),
                }
            ],
            "usage": {
                "prompt_tokens": prompt_tokens,
                "completion_tokens": out["usage"]["completion_tokens"],
            },
            "x_elapsed_s": round(time.time() - t0, 2),
        }
        data = json.dumps(res).encode()
        self.send_response(200)
        self.send_header("content-type", "application/json")
        self.send_header("x-request-id", res["id"])
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


ThreadingHTTPServer(("127.0.0.1", port), H).serve_forever()
