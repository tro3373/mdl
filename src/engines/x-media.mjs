function renderImage(url, alt, imageStyle) {
  if (imageStyle === 'noImage') return '';
  if (imageStyle === 'obsidian' || imageStyle === 'obsidian-nofolder') {
    return `![[${url}]]`;
  }
  return `![${alt}](${url})`;
}

export function renderMedia(media, imageStyle) {
  if (!media) return '';
  const out = [];
  for (const photo of media.photos || []) {
    out.push(renderImage(photo.url, photo.altText || 'photo', imageStyle));
  }
  for (const video of media.videos || []) {
    const label = video.type === 'gif' ? 'GIF' : 'Video';
    const thumb = video.thumbnail_url
      ? renderImage(video.thumbnail_url, label, imageStyle)
      : '';
    out.push(thumb ? `${thumb}\n\n[${label}](${video.url})` : `[${label}](${video.url})`);
  }
  if (media.external?.url) out.push(`[Video](${media.external.url})`);
  return out.filter(Boolean).join('\n\n');
}
