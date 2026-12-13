from fastapi import FastAPI, Request
from fastapi.concurrency import run_in_threadpool
import numpy as np, onnxruntime as ort
from tokenizers import Tokenizer
import os, threading

MODEL_PATH = "/models/model_quantized.onnx"
TOK_PATH = "/models/tokenizer.json"
MAX_TOKENS = int(os.environ.get("MAX_TOKENS", "768"))
MAX_CONCURRENT = int(os.environ.get("MAX_CONCURRENT", "2"))

LABELS = ["toxicity","severe_toxicity","obscene","threat","insult","identity_attack","sexual_explicit"]
THRESH = {"toxicity":0.6,"severe_toxicity":0.5,"obscene":0.6,"threat":0.5,"insult":0.6,"identity_attack":0.6,"sexual_explicit":0.5}

tok = Tokenizer.from_file(TOK_PATH)
tok.enable_truncation(max_length=MAX_TOKENS)
so = ort.SessionOptions()
so.intra_op_num_threads = int(os.environ.get("N_THREADS","3"))
so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
sess = ort.InferenceSession(MODEL_PATH, so, providers=["CPUExecutionProvider"])
INPUTS = {i.name for i in sess.get_inputs()}
sem = threading.Semaphore(MAX_CONCURRENT)

app = FastAPI()

def score(text):
    with sem:
        enc = tok.encode(text)
        feed = {"input_ids": np.array([enc.ids],dtype=np.int64), "attention_mask": np.array([enc.attention_mask],dtype=np.int64)}
        feed = {k:v for k,v in feed.items() if k in INPUTS}
        logits = sess.run(None, feed)[0][0]
        probs = 1.0/(1.0+np.exp(-logits))
        return {LABELS[i]: float(probs[i]) for i in range(min(len(LABELS), len(probs)))}

def texts_of(data):
    out = []
    if isinstance(data, str): out = [data]
    elif isinstance(data, list):
        for it in data:
            if isinstance(it, str): out.append(it)
            elif isinstance(it, dict) and isinstance(it.get("text"), str): out.append(it["text"])
    return [t for t in out if t and t.strip()]

@app.get("/health")
async def health():
    return {"status":"ok","model":"multilingual-toxicity-small-quantized","max_tokens":MAX_TOKENS,"max_concurrent":MAX_CONCURRENT}

@app.post("/v1/moderations")
async def moderations(req: Request):
    body = await req.json()
    texts = texts_of(body.get("input"))
    if not texts:
        return {"results":[{"flagged":False,"categories":{},"category_scores":{}}]}
    results = []
    for text in texts:
        scores = await run_in_threadpool(score, text)
        categories = {label: True for label, prob in scores.items() if prob >= THRESH.get(label, 0.6)}
        results.append({"flagged": bool(categories), "categories": categories, "category_scores": {k: round(v, 4) for k, v in scores.items()}})
    return {"results": results}
