// Read a display preview only. Keep the original TIFF bytes in the project.
async function wbTiff(buffer) {
  const fail = message => { throw new Error(message); };
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < 8) fail('TIFF 文件头不完整。');
  if (buffer.byteLength > 64 * 1024 * 1024) fail('TIFF 文件超过 64 MiB 预览上限。');
  const view = new DataView(buffer);
  const range = (offset, size) => {
    if (offset < 8 || offset + size > view.byteLength) fail('TIFF 数据缺失或偏移量无效。');
  };
  const order = view.getUint16(0);
  const little = order === 0x4949;
  if (!little && order !== 0x4d4d) fail('无法识别 TIFF 字节顺序。');
  const u16 = pos => view.getUint16(pos, little);
  const u32 = pos => view.getUint32(pos, little);
  if (u16(2) !== 42) fail('仅支持标准 TIFF，暂不支持 BigTIFF。');

  const directory = u32(4);
  range(directory, 2);
  const entries = u16(directory);
  const start = directory + 2;
  range(start, entries * 12 + 4);
  const tags = new Map();
  for (let i = 0; i < entries; i++) {
    const entry = start + 12 * i;
    const tag = u16(entry);
    if (tags.has(tag)) fail('TIFF 中有重复的标签。');
    tags.set(tag, entry);
  }
  // Only decode numeric tags used here, with exactly the expected element count.
  function values(tag, count, fallback) {
    const entry = tags.get(tag);
    if (!entry) {
      if (fallback === undefined) fail('TIFF 缺少必需的图像信息。');
      return Array(count).fill(fallback);
    }
    const type = u16(entry + 2);
    if ((type !== 3 && type !== 4) || u32(entry + 4) !== count)
      fail('TIFF 图像标签的格式或数量不匹配。');
    const size = type === 3 ? 2 : 4;
    const address = count * size <= 4 ? entry + 8 : u32(entry + 8);
    range(address, count * size);
    const get = size === 2 ? u16 : u32;
    return Array.from({ length: count }, (_, i) => get(address + size * i));
  }
  const one = (tag, fallback) => values(tag, 1, fallback)[0];
  if (u32(start + entries * 12) || tags.has(330) || one(254, 0) !== 0 ||
      one(255, 1) !== 1 || (tags.has(297) && values(297, 2).join() !== '0,1'))
    fail('仅支持单页 TIFF。请单独导出需要标注的图像。');
  // ImageJ can store a stack behind just one image directory.
  const description = tags.get(270);
  if (description && u16(description + 2) === 2 && u32(description + 4) > 4) {
    const addr = u32(description + 8), bytes = u32(description + 4);
    range(addr, bytes);
    const header = String.fromCharCode(...new Uint8Array(buffer, addr, Math.min(bytes, 4096)));
    if (header.startsWith('ImageJ=')) {
      for (const match of header.matchAll(/^(?:images|slices|channels|frames)=(\d+)/gm))
        if (Number(match[1]) > 1) fail('检测到 ImageJ 图像堆栈。仅支持单页 TIFF。');
    }
  }
  if (one(259, 1) !== 1 || one(317, 1) !== 1)
    fail('仅支持未压缩 TIFF。可使用无损 PNG 副本。');
  if (one(274, 1) !== 1) fail('暂不支持带旋转或镜像方向的 TIFF。');
  if (one(266, 1) !== 1 || one(284, 1) !== 1 || [322,323,324,325,338].some(t => tags.has(t)))
    fail('暂不支持反序位、分平面、分块或带额外通道的 TIFF。');
  const w = one(256), h = one(257), rows = one(278, h);
  if (!w || !h || !rows || w > 16384 || h > 16384 || w * h > 16777216)
    fail('TIFF 尺寸无效或过大。单边上限 16384 像素，总计最多 16777216 像素。');
  const channels = one(277, 1), photo = one(262);
  const gray = channels === 1 && (photo === 0 || photo === 1);
  if (!gray && !(channels === 3 && photo === 2)) fail('仅支持灰度或 RGB 图像。');
  const bits = values(258, channels, 1);
  if (bits.some(b => b !== 8 && !(gray && b === 16)) || values(339, channels, 1).some(t => t !== 1))
    fail('仅支持无符号 8 或 16 位灰度图及 8 位 RGB 图。');
  const stride = channels * bits[0] / 8;
  const count = Math.ceil(h / rows);
  const offsets = values(273, count), lengths = values(279, count);
  const regions = [[directory, start + entries * 12 + 4]];
  for (let i = 0; i < count; i++) {
    const expected = w * stride * Math.min(rows, h - i * rows);
    if (lengths[i] !== expected) fail('TIFF 像素数据长度与图像尺寸不符。');
    range(offsets[i], expected);
    regions.push([offsets[i], offsets[i] + expected]);
  }
  regions.sort((a, b) => a[0] - b[0]);
  if (regions.some(([pos], i) => i && regions[i - 1][1] > pos)) fail('TIFF 数据区重叠。');
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) fail('浏览器无法创建 TIFF 预览画布。');
  const pixels = ctx.createImageData(w, h);
  const rgba = pixels.data;
  let out = 0;
  for (let i = 0; i < count; i++) {
    const end = offsets[i] + lengths[i];
    for (let p = offsets[i]; p < end; p += stride) {
      if (gray) {
        // Fixed full-range conversion, independent of the contents of each image.
        const v = stride === 2 ? Math.round(u16(p) / 257) : view.getUint8(p);
        rgba[out] = rgba[out+1] = rgba[out+2] = photo === 0 ? 255 - v : v;
      } else {
        rgba[out] = view.getUint8(p);
        rgba[out+1] = view.getUint8(p+1);
        rgba[out+2] = view.getUint8(p+2);
      }
      rgba[out+3] = 255;
      out += 4;
    }
  }
  ctx.putImageData(pixels, 0, 0);
  const preview = canvas.toDataURL('image/png');
  if (!preview.startsWith('data:image/png;base64,')) fail('浏览器无法生成 TIFF 预览。');
  return preview;
}
