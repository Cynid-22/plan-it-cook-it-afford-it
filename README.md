# Plan It, Cook It, Afford It

CNIT 11000 Capstone Project. An AI meal planner for adult (18+) college students on a budget.

Enter your weekly budget, the ingredients and seasonings you already have, which meals you want, your kitchen equipment, and any dietary needs or allergies. The app asks Google's Gemini API for:

- a 7-day meal plan built around batch cooking and leftovers
- recipes with step-by-step instructions and substitutions using what you already have
- a grocery list of only what you need to buy, with estimated prices and a budget check
- a prep schedule for the week

Any recipe can be swapped (too expensive, don't like it, allergy, missing equipment) and the grocery list and prep schedule update to match.

## Caution checks

- **Allergy check (not AI):** the server scans every recipe for your listed allergies and related ingredients (for example "milk" also matches cheese, butter and yogurt) and shows a red warning on any match.
- **Budget check (not AI):** the server adds up the grocery list itself instead of trusting the AI's total.
- **Food safety:** each recipe lists AI-generated allergens and safety notes, and the page shows a fixed USDA safe-temperature table that does not come from the AI.

AI can be confidently wrong. This app is not medical or dietary advice. Check labels and verify with the USDA or FDA.

## Setup

You need [Node.js](https://nodejs.org) 22 or newer and a free Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey).

1. Install dependencies:

   ```powershell
   npm install
   ```

2. Copy the example settings file:

   ```powershell
   Copy-Item .env.example .env
   ```

3. Open `.env` in a text editor and replace `paste-your-key-here` with your key. Do not paste the key anywhere else.

4. Start the app:

   ```powershell
   npm start
   ```

5. Open <http://localhost:3000>.

To run the tests (they use a fake AI and never call Google):

```powershell
npm test
```

### Settings in `.env`

| Setting | Default | Purpose |
| --- | --- | --- |
| `GEMINI_API_KEY` | none (required) | Your Gemini API key |
| `GEMINI_MODEL` | `gemini-4-hydrogen` | Gemini model to use |
| `GEMINI_FALLBACK_MODEL` | `gemini-3.8-flash` | Model to try when the main one is overloaded (HTTP 503) or rate-limited (HTTP 429). Set to `none` to turn off |
| `PORT` | `3000` | Port the app listens on |
| `HOST` | `127.0.0.1` | Network interface. Leave this alone unless you know you need it |
| `ALLOWED_HOSTS` | none | Extra `host:port` values to accept, comma separated |
| `DAILY_AI_REQUEST_LIMIT` | `200` | Most AI requests the whole site sends to Google per day (UTC) |
| `TRUST_PROXY_HOPS` | `0` | Number of proxies in front of the app, so rate limits see real visitor IPs. `1` on Render |
| `RENDER_EXTERNAL_HOSTNAME` | set by Render | Render's public hostname, added to the allowed hosts automatically |

## Security and privacy

**API key**
- The key only lives in `.env` on the server and is never sent to the browser. `.env` is listed in `.gitignore`.
- Requests to Google send the key in the `x-goog-api-key` header, not in the URL, so it cannot end up in logs or browser history.
- Only the `public/` folder is served, so `.env` and the source files cannot be downloaded.

**Network access**
- Run locally, the server listens on `127.0.0.1` only, so other devices on your network cannot reach it.
- Requests whose `Host` header is not on the allowed list (localhost, plus the public hostname when deployed) are rejected, which blocks DNS rebinding.
- Cross-site API requests are rejected and CORS is not enabled.

**Input**
- Every field is checked on the server: length limits, list limits, allowed characters, a budget range and allowlists for meals and equipment. Unknown fields are rejected and request bodies have a size limit.
- Your answers are passed to the AI as clearly marked data, and the AI is told to ignore any instructions inside them.

**AI output**
- The AI must answer in a fixed JSON format. The server checks it, caps every field's length and drops anything unexpected.
- The page builds every element with `textContent`, never `innerHTML`, so AI text cannot run as code.
- A strict Content Security Policy blocks inline scripts, outside scripts and framing.

**Abuse and errors**
- The API allows 20 requests per 15 minutes per IP, at most 3 AI requests at once and a daily cap for the whole site (`DAILY_AI_REQUEST_LIMIT`), which protects your quota.
- Behind a proxy, only the configured number of hops is trusted (`TRUST_PROXY_HOPS`), so a faked `X-Forwarded-For` header cannot get around the rate limit.
- Error messages are generic. Google's error details and stack traces never reach the browser.

**Privacy**
- There are no accounts, no database and no analytics. Nothing is stored on the server, and the plan only exists in the open browser tab.
- The server never logs what you type.
- Your answers are sent to Google's Gemini API. On the free tier Google may use them to improve its products, and human reviewers may read them ([Gemini API Additional Terms](https://ai.google.dev/gemini-api/terms)), so only enter food and kitchen details.

**Dependencies**
- There are only three runtime dependencies: `express`, `helmet` and `express-rate-limit`.
- `npm audit` reports 0 vulnerabilities, and `.npmrc` turns off package install scripts.

### Keeping your key safe

- Never commit `.env`, share it, paste your key into chat or put it in the code. If a key leaks, delete it in Google AI Studio and create a new one.
- If your project folder syncs to a cloud drive such as OneDrive or Dropbox, `.env` is uploaded too. Keep the project outside synced folders, or exclude it from syncing.

## Deploying on Render

The app needs a running Node server to keep the key secret, so a static host such as GitHub Pages cannot run it. A GitHub Actions secret does not help either: it is only available while a workflow runs, and anything a Pages build writes into the site is public.

1. Sign in to [Render](https://render.com) with GitHub and choose **New**, then **Blueprint**.
2. Pick this repository. Render reads `render.yaml` and creates a free web service.
3. When Render asks for `GEMINI_API_KEY`, paste your key there. It is stored encrypted by Render and never enters the repository.
4. Deploy. The site appears at `https://<service-name>.onrender.com`.

Things to know:
- Anyone with the link can use the site, up to the daily cap. There are no user accounts.
- The free tier sleeps after 15 minutes without visitors, so the first visit after that takes about a minute.
- Render keeps its own connection logs, such as IP addresses, which the privacy notice mentions.
- The EEA, Switzerland and UK restriction is a checkbox the visitor confirms, not a technical block.

## Accessibility, privacy and legal requirements

This is a summary of what was done, not legal advice. Have your school's accessibility or legal office review the app before deploying it publicly.

### Accessibility (ADA Title II, WCAG)

- **Target:** WCAG 2.2 Level AA. That covers WCAG 2.1 AA, the standard in the US Department of Justice's ADA Title II rule for state and local government entities, including public universities.
- **Automated testing:** axe-core 4.14 against WCAG 2.0, 2.1 and 2.2 A/AA rules and best practices. It ran on the form, the form showing an error, a generated plan, a plan after a swap, and all three legal pages, and found 0 violations.
- **Manual checks:**
  - Keyboard use, the skip link and focus order.
  - Focus moves to the results when a plan is ready and back to the form when editing.
  - Errors mark the field with `aria-invalid` and move focus to it.
  - Focus outlines and control borders meet the 3:1 contrast minimum.
  - Text contrast is at least 4.5:1.
  - The layout reflows at 320 px wide.
  - Reduced motion is respected.
- **Statement:** see `public/accessibility.html`.
- **Not yet done:** testing by real screen reader users (NVDA, JAWS, VoiceOver).

### Privacy and data protection

- **Data minimization:** the app has no accounts, database, cookies, browser storage, analytics or third-party scripts and fonts. It never asks for names, emails or locations.
- **Health-related data:** dietary needs and allergies can count as health information. They are optional, and the user must give explicit consent before they are sent to Google. Some state laws, such as Washington's My Health My Data Act, require this kind of consent.
- **IP address:** held in memory for up to 15 minutes for rate limiting, and never logged.
- **Notices:** a privacy notice at `public/privacy.html` and terms of use at `public/terms.html`.

### Age and region requirements

- **18 and over only:** Google's Gemini API terms require users to be 18 or older, and forbid apps "directed towards or likely to be accessed by" anyone under 18.
  - The app says it is for adults.
  - Users must tick an 18+ box before building a plan.
  - The server rejects any request without that confirmation.
  - The app is not directed to children and asks for no personal information. The only identifier it handles, the IP address, is held briefly in memory for rate limiting. This is how it is designed to stay outside COPPA (children under 13). The 18+ checkbox is a self-declaration and cannot verify anyone's age.
- **No EEA, Switzerland or UK users:** Google's terms allow only paid API access for apps offered there. While the app uses the free tier, it states it is not offered in those regions, and users confirm this.

### AI and safety disclosures

- **Labeling:** AI-generated content is labeled throughout.
- **Not advice:** the app says it does not give medical, nutrition or allergy advice, which Google's terms also prohibit.
- **Allergy check:** a notice above the recipes explains that the automatic check matches ingredient names only, and that a recipe without a warning is not guaranteed safe.
- **Cooking temperatures:** these come from a fixed USDA table, not from the AI.

### If you deploy it publicly

The app is built to run on your own computer. Before putting it on the internet you would also need:
- HTTPS.
- A real contact address in the privacy notice.
- A way to keep EEA, Swiss and UK users out, or a paid API tier.
- Per-user quotas.
- A review of the hosting provider's terms.

You should also check that the project name does not infringe a trademark.

## Project structure

```
server.js           starts the app, loads .env
render.yaml         Render blueprint for the public deployment
src/app.js          Express app, security middleware, API routes
src/gemini.js       Gemini REST client with timeouts and retries
src/prompts.js      system instructions and response schemas
src/validation.js   request validation
src/plan.js         AI output validation, budget totals
src/allergens.js    allergy check that does not use AI
public/             the web page, privacy notice, terms and accessibility statement
public/tokens.css   colours, type and spacing tokens; base.css holds the shared base rules
public/fonts/       Gabarito and Manrope, served locally under the SIL Open Font License
test/               automated tests
```
