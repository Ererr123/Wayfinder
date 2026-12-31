// Draws the sky's WebGL canvas and its DOM labels into a single PNG-ready canvas.
// The caller renders first and invokes composite() in the same task so the drawing
// buffer still holds the frame.

// Converts a CSS rgb/rgba or hex colour into luminance-preserving night-vision red.
export function redOf(colour) {
  if (typeof colour !== 'string') return 'rgb(234, 0, 0)';
  const trimmed = colour.trim();
  if (trimmed.startsWith('#')) {
    let hex = trimmed.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      hex = hex.slice(0, 3).split('').map((ch) => ch + ch).join('');
    }
    if (hex.length >= 6) {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        return `rgb(${Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b)}, 0, 0)`;
      }
    }
  }
  const nums = trimmed.match(/[\d.]+/g);
  if (!nums || nums.length < 3) return 'rgb(234, 0, 0)';
  const r = Number(nums[0]);
  const g = Number(nums[1]);
  const b = Number(nums[2]);
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
    return 'rgb(234, 0, 0)';
  }
  const lum = Math.max(0, Math.min(255, Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b)));
  if (nums.length >= 4 && Number.isFinite(Number(nums[3]))) {
    return `rgba(${lum}, 0, 0, ${Number(nums[3])})`;
  }
  return `rgb(${lum}, 0, 0)`;
}

// Snapshots visible label nodes inside #sky-labels into composite() descriptors.
export function collectSkyLabels(container = typeof document !== 'undefined' ? document.getElementById('sky-labels') : null) {
  if (!container || typeof container.querySelectorAll !== 'function') return [];
  const rootRect = container.getBoundingClientRect();
  const nodes = container.querySelectorAll('.sky-label');
  const labels = [];
  for (const node of nodes) {
    if (node.hidden) continue;
    const text = node.textContent?.trim();
    if (!text) continue;
    const rect = node.getBoundingClientRect();
    if (rect.width <= 0 && rect.height <= 0) continue;
    labels.push({
      el: node,
      text,
      left: rect.left - rootRect.left,
      top: rect.top - rootRect.top,
      height: rect.height,
    });
  }
  return labels;
}

export function composite(source, labels = [], {
  width,
  height,
  scale = 1,
  red = false,
  decorate,
} = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(source, 0, 0, width, height);

  ctx.save();
  ctx.scale(scale, scale); // labels are positioned in CSS px
  ctx.textBaseline = 'middle';
  const styleFn = typeof getComputedStyle === 'function' ? getComputedStyle : null;
  for (const label of labels) {
    if (!label?.el) continue;
    const text = label.text ?? label.el.textContent;
    if (!text) continue;
    const style = label.style ?? (styleFn ? styleFn(label.el) : null);
    if (!style) continue;
    const opacity = Number(style.opacity);
    if (Number.isFinite(opacity) && opacity <= 0) continue;
    ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    if ('letterSpacing' in ctx) {
      ctx.letterSpacing = !style.letterSpacing || style.letterSpacing === 'normal' ? '0px' : style.letterSpacing;
    }
    ctx.fillStyle = red ? redOf(style.color) : style.color;
    ctx.globalAlpha = Number.isFinite(opacity) ? opacity : 1;
    ctx.fillText(text, label.left, label.top + (label.height || 0) / 2);
  }
  ctx.restore();

  decorate?.(ctx, { width, height, scale });
  return canvas;
}

export function toPng(canvas) {
  return new Promise((done, fail) => {
    const release = () => {
      try {
        canvas.width = 0;
        canvas.height = 0;
      } catch {
        // Ignore if a test stub lacks mutable dimensions.
      }
    };
    if (!canvas || typeof canvas.toBlob !== 'function') {
      release();
      fail(new Error('The picture could not be encoded.'));
      return;
    }
    canvas.toBlob((blob) => {
      // Return pixel memory immediately instead of waiting for GC.
      release();
      if (blob) done(blob);
      else fail(new Error('The picture could not be encoded.'));
    }, 'image/png');
  });
}
