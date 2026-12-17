"""Optional offline Chromium checks for the WB TIFF preview. Run as a script."""
from pathlib import Path
import shutil
import struct

from playwright.sync_api import sync_playwright


SOURCE = Path(__file__).resolve().parents[1] / "scripts" / "wb_tiff.js"


def example(samples, bits=8, photo=1, order="<", strips=1, next_page=0, override=None):
    """Encode a 2x2 geometric fixture without TIFF or imaging dependencies."""
    def pack(fmt, *values):
        return struct.pack(order + fmt, *values)

    channels = 3 if photo == 2 else 1
    raster = pack(("H" if bits == 16 else "B") * len(samples), *samples)
    length = len(raster) // strips
    tags = {
        256: [2], 257: [2], 258: [bits] * channels, 259: [1], 262: [photo],
        273: [8 + i * length for i in range(strips)], 277: [channels],
        278: [2 // strips], 279: [length] * strips, 339: [1] * channels,
    }
    tags.update(override or {})
    offset = 8 + len(raster)
    extra = offset + 2 + 12 * len(tags) + 4
    directory = pack("H", len(tags))
    payload = b""
    for tag, values in sorted(tags.items()):
        is_long = tag in (256, 257, 273, 278, 279)
        value = values if tag == 270 else pack(("I" if is_long else "H") * len(values), *values)
        directory += pack("HHI", tag, 2 if tag == 270 else 4 if is_long else 3, len(values))
        if len(value) <= 4:
            directory += value.ljust(4, b"\0")
        else:
            directory += pack("I", extra + len(payload))
            payload += value
    return ((b"II" if order == "<" else b"MM") + pack("HI", 42, offset) + raster +
            directory + pack("I", next_page) + payload)


def main():
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=shutil.which("chromium"))
        page = browser.new_page()
        page.add_script_tag(content=SOURCE.read_text(encoding="utf-8"))

        def preview(blob):
            return page.evaluate("""async bytes => {
                let url;
                try { url = await wbTiff(Uint8Array.from(bytes).buffer); }
                catch (err) { return 'error: ' + err.message; }
                const image = new Image();
                image.src = url;
                await image.decode();
                if (image.width !== 2 || image.height !== 2) throw Error('Invalid size');
                const ctx = document.createElement('canvas').getContext('2d');
                ctx.drawImage(image, 0, 0);
                return Array.from(ctx.getImageData(0, 0, 2, 2).data);
            }""", list(blob))

        def grayscale(vals):
            return [c for val in vals for c in (val, val, val, 255)]

        gray = [19, 87, 123, 201]
        rgb = [15, 20, 50, 55, 57, 89, 96, 140, 180, 195, 200, 255]
        for order in ("<", ">"):
            for strips in (1, 2):
                opts = dict(order=order, strips=strips)
                assert preview(example(gray, **opts)) == grayscale(gray)
                assert preview(example(gray, photo=0, **opts)) == grayscale(255 - v for v in gray)
                assert preview(example([0, 32768, 41120, 65535], bits=16, **opts)) == grayscale([0, 128, 160, 255])
                assert preview(example(rgb, photo=2, **opts)) == [
                    c for i in range(0, 12, 3) for c in (*rgb[i:i + 3], 255)]
        invalid = [
            (b"II", "文件头"), (example(gray)[:-1], "偏移量"),
            (example(gray, next_page=8), "单页"),
            (example(gray, strips=2, override={273: [8, 8]}), "重叠"),
            (example(gray, override={273: [12]}), "重叠"),
            (example(gray, override={270: b"ImageJ=1.54\nimages=12\n"}), "堆栈"),
        ]
        for tag, val, msg in [(256, 17000, "尺寸"), (257, 0, "尺寸"), (259, 5, "未压缩"),
                              (273, 0xffffffff, "偏移量"), (279, 3, "长度"),
                              (278, 0, "尺寸"), (330, 1, "单页"), (339, 3, "无符号"),
                              (274, 2, "方向"), (322, 32, "分块")]:
            invalid.append((example(gray, override={tag: [val]}), msg))
        for blob, msg in invalid:
            error = preview(blob)
            assert isinstance(error, str) and msg in error, error
        browser.close()
        print(f"TIFF checks passed (16 preview comparisons, {len(invalid)} rejected inputs).")


if __name__ == "__main__":
    main()
