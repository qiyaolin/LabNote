"""Build a self-contained, local demo. No server, packages or private data required."""
from pathlib import Path
import sys

src = Path(__file__).resolve().parent
out = Path(sys.argv[1]).resolve() if len(sys.argv)>1 else src.parents[1]/'Preview'
out.mkdir(parents=True,exist_ok=True)
def read(name):
    return (src/name).read_text(encoding='utf-8')

def render(offline):
    names=['book.js','citations.js','brief.js','ui.js','forms.js','sheets.js','events.js']
    if not offline:
        names.append('host.js')
    script='\n'.join(read(name) for name in names)
    fragment=read('app.html').replace('/*STYLE*/',read('app.css')+read('sheets.css')).replace('/*SCRIPT*/',script)
    assert len(fragment.encode())<1_000_000 and '</script>' not in script
    if not offline:
        assert not any(k in fragment for k in [r'\n',r'\"'])
        return fragment
    return read('head.html') + fragment + '\n</body></html>\n'

# Windows treats names differing only in case as the same file.
(out/'hosted').mkdir(exist_ok=True)
(out/'hosted'/'labnote-cloning-notebook.html').write_text(render(False),encoding='utf-8')
(out/'LabNote-Cloning-Notebook.html').write_text(render(True),encoding='utf-8')
