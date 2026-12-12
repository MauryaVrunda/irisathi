# Model contributor handoff

The trained model is already present and connected to the screening API. This page records the files, contract, and local checks so another contributor can reproduce the setup or replace the checkpoint safely.

## Files currently in the project

```text
backend/
  app/services/model_service.py
  models/dr_classifier/
    aptos_efficientnet_b0_best.pth
    metadata.json
    metadata.example.json
```

The `.pth` file is a PyTorch state-dict checkpoint, not TorchScript. `model_service.py` rebuilds torchvision EfficientNet-B0 and replaces its classifier with five outputs. It loads `model_state_dict` (or a raw EfficientNet state dict) using strict key matching.

The included metadata records:

- Architecture: `efficientnet_b0`
- Input size: 224 × 224
- Input: RGB, normalized with ImageNet mean `[0.485, 0.456, 0.406]` and standard deviation `[0.229, 0.224, 0.225]`
- Class order: No DR, Mild NPDR, Moderate NPDR, Severe NPDR, Proliferative DR
- Recorded validation macro-F1: 0.6831 at epoch 17

The metrics should be accompanied by the dataset split and evaluation method when those details are available. Softmax confidence is not calibrated. Do not place training images or patient-identifying data in this repository.

## Runtime setup

From `backend/` on Windows PowerShell:

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

Then start the API:

```powershell
python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

Use a CPU or CUDA PyTorch wheel that matches the target machine, with a compatible TorchVision version. CPU inference is supported. Set `MODEL_DEVICE=cpu` to force it or leave `auto` to use CUDA when available.

At the repository root, start the website in another terminal:

```powershell
npm install
npm run dev -- --host 127.0.0.1 --port 3000
```

The frontend API address is configured by `VITE_API_URL` in the root `.env.local` (default `http://127.0.0.1:8000`). The backend's `CORS_ORIGINS` must contain the frontend's full origin.

## Replacing or retraining the model

Keep a replacement checkpoint compatible with `model_service.py` and update `metadata.json` with the actual run name, architecture, input size, normalization, class order, and evaluation details. The present inference adapter assumes EfficientNet-B0, five logits, 224 × 224 bilinear resize, RGB, and ImageNet normalization. If any of these differ, update preprocessing and output handling alongside the checkpoint. Do not report placeholder or unrelated metrics as model results.

Required class index order:

```json
{
  "No DR": 0,
  "Mild NPDR": 1,
  "Moderate NPDR": 2,
  "Severe NPDR": 3,
  "Proliferative DR": 4
}
```

After replacing artifacts, restart the API and check `GET /api/health` for `model_ready: true`. Then submit a readable retinal image to `POST /api/screenings/analyze` using multipart field `file`. Check the response grade and all five probabilities. An incompatible checkpoint should leave the model unavailable and report its load error through the health route.

## API contract

Successful inference returns the model identifier, grade index and name, five softmax percentages, processing time, image checks, and an explainability status. When requested, standard Grad-CAM is computed from the loaded EfficientNet-B0 checkpoint and the same preprocessed tensor used for classification. Its target defaults to the predicted class, and the final convolutional feature layer is `features.8.0`. Grad-CAM failure is reported separately and does not discard a valid prediction. `POST /api/screenings/explain` accepts the original image with `target_class` 0–4 to generate a selected-class map using the same model and preprocessing. These maps show class-relevant image regions; they are not lesion detections and do not prove a diagnosis. Before inference, the backend rejects images without a dark-corner pattern consistent with the circular fundus field in its training images. This remains a heuristic, not a trained or validated retinal-image detector: tight crops may be rejected, and some non-retinal images may still pass. Demo sample cases in the website remain precomputed illustrations and are labelled separately; only an uploaded or camera-captured image is sent to model inference.

## Limits

This prototype is not clinically validated. The image-type heuristic is not a substitute for a dedicated fundus-versus-non-fundus model, and predictions require review by a qualified professional; they must not be presented as a confirmed diagnosis. Patient-record endpoints are local prototype storage without authentication or encryption; use synthetic data only.
