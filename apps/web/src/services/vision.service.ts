import { api } from './api';

export type AllowedImageMimeType = 'image/jpeg' | 'image/png' | 'image/webp';

export interface AnalyzeImageResponse {
  model: string;
  description: string;
  capturedAt: string;
  imageBytes: number;
}

export function analyzeScreenImage(payload: {
  imageBase64: string;
  mimeType: AllowedImageMimeType;
  prompt?: string;
}): Promise<AnalyzeImageResponse> {
  return api.post<AnalyzeImageResponse>('/v1/vision/analyze-image', payload);
}
