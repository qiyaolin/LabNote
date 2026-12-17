"""Build a portable demo and a conversation preview from the same UI."""
from pathlib import Path
import sys

base = Path(__file__).resolve().parent
out = Path(sys.argv[1]).resolve() if len(sys.argv)>1 else base.parents[1]/"Preview"
out.mkdir(parents=True,exist_ok=True)

def read(name):
    return (base/name).read_text(encoding="utf-8")

def render(local):
    parts = ["model.js","ui.js","offline.js" if local else "host.js"]
    js = "\n".join(read(name) for name in parts)
    js = js.replace("if (typeof module === 'object' && module && module.exports) module.exports = Readings;", "")
    assert '</script>' not in js
    html = read('app.html').replace('/*STYLE*/',read('style.css')).replace('/*SCRIPT*/',js)
    assert len(html.encode())<1_000_000
    if local:
        return read('shell.html').replace('<!--WORKSPACE-->',html)
    assert not any(k in html for k in [r'\n',r'\"'])
    return html

(out/'LabNote-Readings.html').write_text(render(True),encoding='utf-8')
(out/'hosted').mkdir(exist_ok=True)
(out/'hosted'/'labnote-readings.html').write_text(render(False),encoding='utf-8')
