# Unlost (PS 01: The Lost & Found Detective)

AI-powered Lost & Found platform built with **Google GenAI SDK** (`google-genai`), **Google ADK** (`google-adk`), **Cloud Firestore**, **Cloud Run**, and **Secret Manager** inside $0 Free Tier limits.

## Architecture

1. **IntakeVisionAgent** (`GEMINI_FAST_MODEL` + `GEMINI_EMBEDDING_MODEL`): Extracts public traits, redacts private ownership clues, generates server-side Gaussian-blurred WebP thumbnails for found items, and caches embeddings.
2. **DetectiveMatcherAgent** (`GEMINI_REASONING_MODEL`): Combines cosine similarity, Haversine spatial decay, and causal timestamp filtering to rank candidate matches with explainable reasoning traces.
3. **VerificationAgent** (`GEMINI_REASONING_MODEL`): Generates 3 non-leading challenge questions from private clues and grades answers strictly (max 2 attempts).
4. **RecoveryCoordinatorAgent** (`GEMINI_FAST_MODEL` + deterministic `select_campus_safe_zone` ADK `FunctionTool`): Picks the nearest curated campus safe zone with a Google Maps link and issues a one-time 6-digit PIN to the claimant (stored only as a keyed HMAC hash; never sent to the finder).

## Local Development

```bash
# Backend
python -m venv .venv
source .venv/bin/activate  # Windows: .venv\Scripts\activate
pip install -e ".[dev]"
uvicorn backend.main:app --reload --port 8080

# Frontend
cd frontend
npm install
npm run dev
```

## Testing & Linting

```bash
ruff check backend tests
pytest -v
cd frontend && npm run build
```

## Cloud Run Deployment ($0 Free Tier)

```bash
gcloud run deploy lost-found-detective \
  --source . \
  --region us-central1 \
  --allow-unauthenticated \
  --set-env-vars STORAGE_BACKEND=firestore,USE_SECRET_MANAGER=true
```
