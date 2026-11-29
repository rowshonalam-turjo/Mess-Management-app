export async function resizeImageFileToDataUrl(
  file: File,
  options: { maxDimension?: number; maxDataUrlLength?: number; quality?: number } = {},
): Promise<string> {
  const maxDimension = options.maxDimension ?? 900;
  const maxDataUrlLength = options.maxDataUrlLength ?? 600_000;
  const initialQuality = options.quality ?? 0.82;

  if (!file.type.startsWith('image/')) {
    throw new Error('Please select an image file (JPG, PNG, or WebP).');
  }
  if (file.size > 12 * 1024 * 1024) {
    throw new Error('Image file must be 12 MB or smaller.');
  }

  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not read the selected image.'));
      }
    };
    reader.onerror = () => reject(new Error('Could not read the selected image.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Could not decode the selected image.'));
    image.src = rawDataUrl;
  });

  const scale = Math.min(1, maxDimension / Math.max(img.width || 1, img.height || 1));
  const width = Math.max(1, Math.round(img.width * scale));
  const height = Math.max(1, Math.round(img.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return rawDataUrl;
  }
  ctx.drawImage(img, 0, 0, width, height);

  const webp = canvas.toDataURL('image/webp', initialQuality);
  if (webp.startsWith('data:image/webp') && webp.length <= maxDataUrlLength) {
    return webp;
  }
  const jpeg = canvas.toDataURL('image/jpeg', initialQuality);
  if (jpeg.length <= maxDataUrlLength) {
    return jpeg;
  }
  return canvas.toDataURL('image/jpeg', 0.65);
}
