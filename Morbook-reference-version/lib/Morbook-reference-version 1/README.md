# Morbook
Create Kids Books, Notebooks & Workbooks in Seconds.

## Clone & Improve — TPT bulk production (v0.2)

Give Morbook one TPT product (title + link), a list, or a CSV/Excel file. For each product it:

1. Reads the public TPT page (title, grades, page count, rating, description).
2. Plans an **original, better** product with the HARD AUTO rules: reference analysis, page-by-page plan, SEO title (≤75 chars), description, 3 subjects + 6 tags.
3. Generates every page with OpenAI Images and places it on an exact **A4 page, 1414×2000 px**.
4. Runs QA: missing / blank / wrong-size / identical pages are regenerated automatically (up to 2 times), page count and order are checked.
5. Exports **PDF A4 + PDF US Letter**, 4 preview images (2000×2000, built from the real pages) and a ZIP:

```
Product_Name/
  PDF/            A4 + US Letter
  PNG_Pages/      every page
  Cover/          cover.png
  Preview/        4 preview images + preview plan
  Answer_Key/     answer key pages + answer-key.txt
  Teacher_Guide/  teacher pages + teacher-guide.txt
  SEO/            listing.txt + metadata.json
  Reports/        production-report.txt, page-prompts.txt, plan.json
```

Then you review each page (Regenerate / Edit prompt / AI rewrite / Approve) and publish on TPT yourself.

## AI providers (your own keys)

Open **AI Settings** in the app and paste the keys you have:

| Job | Providers | Default model |
|---|---|---|
| Plan, SEO, description, tags | OpenAI or Google Gemini | `gpt-4.1` / `gemini-3.5-flash` |
| Cover and page images | fal.ai (FLUX) or OpenAI Images | `fal-ai/flux/schnell` / `gpt-image-1` |

With **Auto**, Morbook uses whichever key is connected (text: OpenAI first, then Gemini; images: fal.ai first, then OpenAI). You can also pick a provider and type any model id. Keys are sent to Morbook's server with each request only to call the provider and are never stored there. Tick **Remember keys on this device** to keep them in this browser.

## Setup on Vercel

1. Import this repo as a Vercel project (framework: **Other**, no build command).
2. Optional — server keys used when a user has not added their own: `OPENAI_API_KEY`, `GEMINI_API_KEY`, `FAL_KEY`. If you set any, also set `APP_PASSWORD` so nobody else can spend them (type it in AI Settings). Optional model overrides: `OPENAI_TEXT_MODEL`, `GEMINI_TEXT_MODEL`, `OPENAI_IMAGE_MODEL`.
3. Deploy.

## How it runs (honest limits of v0.2)

- The queue runs **in your browser tab** and saves everything in the browser (IndexedDB) after every page. Closing the tab pauses production; when you come back, click **Start / resume** and it continues where it stopped. Completed pages are never lost.
- Server-side background jobs (keep working with the tab closed, access from any device) need a database and file storage (e.g. Supabase + Vercel Blob). That is the next phase.
- Images are generated at 1024×1536 and placed on the 1414×2000 A4 page (about 170 DPI at A4 print size).
- Not checked automatically: spelling inside images, whether drawn answers match the answer key, originality vs the reference artwork, TPT taxonomy names. The report lists these for your review.
- Costs shown are estimates. Check your OpenAI billing.

## Development

```
node tests/run.js                          # unit + API tests (network mocked)
MOCK=1 PORT=4321 node tests/dev-server.js  # local server with fake OpenAI/TPT
python3 tests/e2e.py                       # full browser test against the mock server
```
