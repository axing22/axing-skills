const IMAGE_SLOT_PATTERN = /<!--\s*IMAGE_SLOT:([a-z0-9-]+)\s*-->/gi;

export function normalizeImagePlan(rawImagePlan = []) {
  return rawImagePlan
    .filter(Boolean)
    .map((item) => ({
      id: item.id,
      alt: item.alt,
      prompt: item.prompt,
      aspect_ratio: item.aspect_ratio,
      placement: item.placement
    }));
}

function toImagePlanMap(imagePlan = []) {
  return new Map(imagePlan.map((item) => [item.id, item]));
}

export function stripImageSlotMarkers(markdown) {
  return String(markdown || '')
    .replace(IMAGE_SLOT_PATTERN, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function applyImageManifestToMarkdown(markdown, imagePlan = [], imageManifest = { images: [] }) {
  const planMap = toImagePlanMap(imagePlan);
  const imageMap = new Map((imageManifest?.images || []).map((item) => [item.id, item]));

  const replaced = String(markdown || '').replace(IMAGE_SLOT_PATTERN, (_match, slotId) => {
    const image = imageMap.get(slotId);
    if (!image?.path) {
      return '';
    }
    const alt = image.alt || planMap.get(slotId)?.alt || slotId;
    return `\n\n![${alt}](${image.path})\n\n`;
  });

  return replaced.replace(/\n{3,}/g, '\n\n').trim();
}

export function buildImagePlanPayload(article) {
  const coverPrompt = article.coverPrompt ?? article.cover_prompt ?? null;
  const imagePlan = article.imagePlan ?? article.image_plan ?? [];
  return {
    title: article.title,
    summary: article.summary,
    cover_prompt: coverPrompt,
    image_plan: normalizeImagePlan(imagePlan)
  };
}
