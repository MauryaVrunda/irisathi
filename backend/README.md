# IRISaathi backend

FastAPI service for the IRISaathi retinal screening prototype. It validates uploaded images, runs the installed EfficientNet-B0 classifier, and exposes health, screening, and local patient-record routes.

## Current model

The model is already included at `models/dr_classifier/aptos_efficientnet_b0_best.pth`, with its training and preprocessing details in `models/dr_classifier/metadata.json`. It is a PyTorch state-dict checkpoint. The loader rebuilds torchvision EfficientNet-B0 with a five-class head and checks the checkpoint keys and tensor shapes at startup. The current metadata reports 224 × 224 input, RGB, ImageNet normalization, and class order No DR, Mild NPDR, Moderate NPDR, Severe NPDR, Proliferative DR.

The validation macro-F1 recorded in the model metadata is 0.6831 at epoch 17. These are training-project metrics, not a clinical validation claim. The softmax confidence values are not calibrated probabilities.

## Setup on Windows PowerShell

From the repository root:

```powershell
cd backend
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

The dependencies include FastAPI, Pillow, NumPy, PyTorch, and TorchVision. Choose CPU or CUDA PyTorch wheels appropriate for the machine if the default package index does not provide the desired build. Keep `torch` and `torchvision` versions compatible. The model can run on CPU; set `MODEL_DEVICE=auto` to use CUDA when available, or `cpu` to force CPU.

## Start the API

From `backend/` with the virtual environment active:

```powershell
python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

The frontend runs separately from the repository root:

```powershell
npm install
npm run dev -- --host 127.0.0.1 --port 3000
```

The root `.env.example` sets `VITE_API_URL=http://127.0.0.1:8000`. Create `.env.local` from it only if you need to change the API address. Backend `CORS_ORIGINS` must include the exact frontend origin.

## Routes

- `GET /api/health` reports API and model readiness.
- `POST /api/screenings/analyze` accepts multipart form data with an image field named `file`; Grad-CAM is requested by default and failures do not remove the prediction.
- `POST /api/screenings/explain` accepts the same image and a `target_class` from 0 to 4 to generate a selected-class Grad-CAM with the loaded checkpoint.
- `GET /docs` shows interactive API documentation.
- Patient create/read routes use a local SQLite database for prototype data.

The screening route checks readability, size, blankness, brightness, and whether the image has a dark-corner pattern consistent with the circular fundus field in the model's training images. It rejects images that fail these checks before inference. The appearance check is a conservative heuristic, not a validated retinal-image detector; unusual crops may be rejected and other dark-corner photos may still pass. Uploaded image bytes are processed in memory and are not saved. Grad-CAM uses the final EfficientNet-B0 convolution (`features.8.0`) and the same preprocessed tensor used by classification. The optional heatmap and blended image are returned in the API response; the frontend keeps them in a separate browser IndexedDB store rather than adding image payloads to screening records in localStorage.

## Replacing the trained model

Keep the checkpoint and `metadata.json` together under `models/dr_classifier/`. The current loader is specifically for an EfficientNet-B0 PyTorch state dict with five output classes. A replacement model must use the same architecture, class order, 224 × 224 RGB preprocessing, and ImageNet normalization, or the inference adapter must be updated to match its training pipeline. Restart the API after replacing either file and confirm `model_ready: true` from `/api/health`.

See [MODEL_HANDOFF.md](MODEL_HANDOFF.md) for the contributor handoff and validation steps.

## Prototype limits

This is a software prototype, not a diagnostic system. The model prediction is screening support and must not be treated as a diagnosis. Patient routes have no authentication or encryption and are for synthetic demo data on a developer machine only. Do not expose this server to a network or use real patient data. Deployment would require security, privacy, and clinical validation.
