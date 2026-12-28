import type { AllowedImageMimeType } from '../services/vision.service';

export interface ImageAttachment {
  base64: string;
  mimeType: AllowedImageMimeType;
  previewUrl: string;
  label: string;
}

const MAX_EDGE_PX = 1280;
const JPEG_QUALITY = 0.82;
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

function drawScaledToJpeg(source: HTMLVideoElement | HTMLImageElement, srcW: number, srcH: number): {
  base64: string;
  previewUrl: string;
} {
  const scale = Math.min(1, MAX_EDGE_PX / Math.max(srcW, srcH, 1));
  const targetW = Math.max(1, Math.round(srcW * scale));
  const targetH = Math.max(1, Math.round(srcH * scale));
  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('No se pudo inicializar el lienzo de captura.');
  }
  ctx.drawImage(source, 0, 0, targetW, targetH);
  const dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
  const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
  return { base64, previewUrl: dataUrl };
}

/** Captures a single on-demand screen/window frame and immediately stops all media tracks. */
export async function captureScreenFrame(): Promise<ImageAttachment> {
  if (!navigator.mediaDevices?.getDisplayMedia) {
    throw new Error('Tu navegador no permite capturar pantalla desde esta pestaña.');
  }
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: { frameRate: { ideal: 1, max: 5 } },
    audio: false,
  });
  try {
    const video = document.createElement('video');
    video.srcObject = stream;
    video.muted = true;
    await video.play();
    // Wait briefly so the browser decodes a complete frame before drawing.
    await new Promise<void>((resolve) => {
      if (video.readyState >= 2 && video.videoWidth > 0) {
        resolve();
        return;
      }
      const onLoaded = () => resolve();
      video.addEventListener('loadeddata', onLoaded, { once: true });
      window.setTimeout(resolve, 600);
    });
    const w = video.videoWidth || 1280;
    const h = video.videoHeight || 720;
    const { base64, previewUrl } = drawScaledToJpeg(video, w, h);
    return {
      base64,
      mimeType: 'image/jpeg',
      previewUrl,
      label: `Captura (${w}×${h})`,
    };
  } finally {
    for (const track of stream.getTracks()) track.stop();
  }
}

/** Converts an uploaded or pasted image File into a resized local JPEG attachment. */
export async function fileToImageAttachment(file: File): Promise<ImageAttachment> {
  const allowed: readonly string[] = ['image/jpeg', 'image/png', 'image/webp'];
  if (!allowed.includes(file.type)) {
    throw new Error('Solo se admiten imágenes JPEG, PNG o WebP.');
  }
  if (file.size === 0 || file.size > MAX_UPLOAD_BYTES * 2) {
    throw new Error('La imagen está vacía o es demasiado grande.');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('No se pudo leer la imagen seleccionada.'));
      img.src = objectUrl;
    });
    const { base64, previewUrl } = drawScaledToJpeg(img, img.naturalWidth, img.naturalHeight);
    return {
      base64,
      mimeType: 'image/jpeg',
      previewUrl,
      label: file.name || 'Imagen adjunta',
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
