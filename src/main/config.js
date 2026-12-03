/**
 * C.A.I.O Configuration
 * Loads and validates environment variables
 */

import 'dotenv/config';

export const config = {
  apiKey: process.env.NVIDIA_API_KEY || '',
  model: process.env.NVIDIA_MODEL || 'meta/llama-3.1-70b-instruct',
  baseURL: process.env.NVIDIA_BASE_URL || 'https://integrate.api.nvidia.com/v1',
};

export function validateConfig() {
  const errors = [];

  if (!config.apiKey || config.apiKey === 'your_api_key_here') {
    errors.push('NVIDIA_API_KEY não configurada no arquivo .env');
  }

  if (!config.model) {
    errors.push('NVIDIA_MODEL não configurado');
  }

  if (!config.baseURL) {
    errors.push('NVIDIA_BASE_URL não configurado');
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

export function getConfig() {
  return { ...config };
}