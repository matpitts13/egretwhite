<img src="build/brand/pigeonslip-icon.svg" alt="Flockton pigeon logo" width="96" height="96">

# Egretwhite

**Website:** https://egretwhite.ravenburst.com · **Download:** [Egretwhite-Portable.exe](https://github.com/matpitts13/egretwhite/releases/latest/download/Egretwhite-Portable.exe) (or the [installer](https://github.com/matpitts13/egretwhite/releases/latest/download/Egretwhite-Setup.exe))

A free Windows app that cleans up product photos in batches: a pure white backdrop, fixed color and brightness, and the product cropped and centered at marketplace sizes. Part of [Flockton](https://flock-ton.ravenburst.com), free tools for small online sellers.

## Use it

1. **Add photos** (JPG, PNG or WebP): drop them on the window or click **Choose photos…**. Shoot on a light, plain backdrop: white paper or poster board, a photo sweep, or a light box.
2. Check each one: click a photo to see it **before and after**. Anything to look at is marked in red in the list (a dark backdrop, very little backdrop found, or a small photo that has to be enlarged).
3. Adjust for the whole batch:
   - **Make the backdrop pure white** and **Fix color and brightness** (both on by default).
   - **How much to whiten**: turn it up if gray patches or shadows stay in the backdrop; down if the edge of a pale product fades.
   - **Shape**: square 2000 × 2000 (Etsy, Shopify, TikTok Shop), square 1600 × 1600 (eBay), 4:3, 4:5, or the photo's own shape.
   - **Crop and center the product**, and how much of the photo it **fills** (85% by default).
   - **Save as** JPG or PNG.
4. **Save all photos** (Ctrl+S) and choose a folder. Each photo is saved as `<name>-white.jpg`; nothing is overwritten, and your originals are never changed.

## How it works

No AI and no uploads. Egretwhite reads the backdrop's color from a band around the photo's edges, scales each color channel so that backdrop becomes a neutral near-white (which also corrects a yellow or blue cast and brightens the product), then turns every pixel close to the backdrop color *and connected to the photo's edge* pure white, with a soft blend at the product's edge. White parts inside the product aren't connected to the edge, so they stay. The product is the box around everything left; it's centered on a white canvas of the chosen size.

Limits: it can't cut a product out of a busy background, and a product the same color as the backdrop (white on white) needs the whitening turned down. iPhone HEIC photos aren't supported; set Camera > Formats > Most Compatible, or share them as JPG.

## Run from source

Needs Node.js 22 or newer.

```
npm install
npm start          # run the app
npm test           # unit tests
npm run smoke      # make sample photos, clean them and check the pixels; writes .smoke/
npm run dist       # build the Windows installer and portable .exe into dist/
```

## Privacy

Everything happens on your computer. The app has no network access, no accounts and no analytics.

## License

MIT. Not affiliated with Etsy, Shopify, TikTok or eBay.
