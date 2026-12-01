"""Contact sheet: python tools/contact-sheet.py out.png cols width img1 img2 ..."""
import sys
from PIL import Image, ImageDraw
out, cols, cw = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
paths = sys.argv[4:]
ims = [Image.open(p).convert('RGB') for p in paths]
ch = int(cw * ims[0].height / ims[0].width)
rows = (len(ims) + cols - 1) // cols
sheet = Image.new('RGB', (cols * cw, rows * (ch + 22)), (20, 20, 20))
d = ImageDraw.Draw(sheet)
for i, (im, p) in enumerate(zip(ims, paths)):
    x, y = (i % cols) * cw, (i // cols) * (ch + 22)
    sheet.paste(im.resize((cw, ch), Image.LANCZOS), (x, y + 22))
    d.text((x + 6, y + 5), p.split('/')[-1], fill=(220, 220, 220))
sheet.save(out)
