# ACT Bus Tracker - Cloudflare Deployment Guide (Beginner Friendly)

This guide assumes you've never used Cloudflare Workers before.

---

## Prerequisites

You'll need:
1. A computer with internet access
2. Node.js installed (v18 or newer)

### Check if Node.js is installed

Open a terminal and run:
```bash
node --version
```

If you see something like `v18.x.x` or `v20.x.x`, you're good. If not, install Node.js:

- **Windows/Mac**: Download from https://nodejs.org/ (choose LTS version)
- **Linux**: `sudo apt install nodejs npm` (Ubuntu/Debian)

---

## Step 1: Create a Cloudflare Account

1. Go to https://dash.cloudflare.com/sign-up
2. Enter your email and create a password
3. Click "Sign up"
4. Check your email and click the verification link
5. You'll land on the Cloudflare dashboard

**You don't need to add a website or domain** - Workers work without one.

---

## Step 2: Install Project Dependencies

Open a terminal and navigate to the worker directory:

```bash
cd /home/kali/act-bus-tracker-worker
```

Install the dependencies:

```bash
npm install
```

You should see output like:
```
added 50 packages in 5s
```

This installs `wrangler` (Cloudflare's CLI tool).

---

## Step 3: Login to Cloudflare from Terminal

Run:

```bash
npx wrangler login
```

**What happens:**
1. Your web browser will open automatically
2. You'll see a Cloudflare page asking "Allow Wrangler to make changes?"
3. Click **"Allow"**
4. You'll see "Successfully logged in" in the browser
5. Go back to your terminal - it should say "Successfully logged in"

If the browser doesn't open automatically, copy the URL shown in the terminal and paste it into your browser.

---

## Step 4: Add the API Key as a Secret

The ACT Transport API requires authentication. We'll store the API key securely as a Cloudflare secret (not in the code).

Run:

```bash
npx wrangler secret put ACT_AUTH_KEY
```

**What happens:**
1. It will prompt: `Enter a secret value:`
2. Paste this key (copy the entire line):
   ```
   NmNlZDdhZTZkOTFlNGYzZGE3ZGNkYzIxZDA1ODdjY2Q6MzEwNjViOUY1MzRiNDYwMmIyMkViRTMzMzlCODkzQzI=
   ```
3. Press Enter
4. You'll see: `Success! Uploaded secret ACT_AUTH_KEY`

**Note:** When you paste, you won't see the text (it's hidden for security). Just paste and press Enter.

---

## Step 5: Deploy the Worker

Run:

```bash
npm run deploy
```

**What happens:**
1. Wrangler compiles your code
2. Uploads it to Cloudflare's edge network
3. You'll see output like:

```
 ⛅️ wrangler 3.x.x
-------------------
Total Upload: 32.5 KiB / gzip: 8.2 KiB
Uploaded act-bus-tracker (1.5 sec)
Published act-bus-tracker (0.3 sec)
  https://act-bus-tracker.YOUR-SUBDOMAIN.workers.dev
```

**Copy that URL** - that's your live bus tracker!

---

## Step 6: Test Your Deployment

1. Open the URL from Step 5 in your browser
2. You should see a map of Canberra with bus markers
3. Try clicking a bus to see the popup with ETA info
4. Try the route filter dropdown

**If you see an error:**
- Wait 30 seconds and refresh (first deploy can take a moment)
- Check the browser console (F12 → Console tab) for error messages

---

## Step 7: Find Your Worker in Cloudflare Dashboard (Optional)

1. Go to https://dash.cloudflare.com
2. In the left sidebar, click **"Workers & Pages"**
3. You'll see `act-bus-tracker` listed
4. Click on it to see:
   - Analytics (requests, errors)
   - Settings
   - Logs

---

## Setting Up a Custom Domain (Optional)

If you want `bus.yourdomain.com` instead of the `.workers.dev` URL:

### Option A: You already have a domain on Cloudflare

1. Edit `wrangler.toml` in the project folder
2. Find the commented routes section and change it to:
   ```toml
   routes = [
     { pattern = "bus.yourdomain.com", custom_domain = true }
   ]
   ```
3. Replace `yourdomain.com` with your actual domain
4. Redeploy:
   ```bash
   npm run deploy
   ```
5. Cloudflare automatically sets up DNS and SSL

### Option B: You don't have a domain on Cloudflare yet

1. Buy a domain or transfer an existing one to Cloudflare
2. Go to https://dash.cloudflare.com
3. Click "Add a site" and follow the instructions
4. Then follow Option A above

---

## Updating the Worker Later

If you make changes to the code:

```bash
cd /home/kali/act-bus-tracker-worker
npm run deploy
```

That's it - changes go live in seconds.

---

## Local Development (Testing Before Deploy)

To test changes locally before deploying:

1. Create a `.dev.vars` file:
   ```bash
   cp .dev.vars.example .dev.vars
   ```

2. Run the local dev server:
   ```bash
   npm run dev
   ```

3. Open http://localhost:8787 in your browser

4. Make changes to `src/index.js` - they auto-reload

5. When happy, deploy with `npm run deploy`

---

## Troubleshooting

### "Error: You must be logged in"
Run `npx wrangler login` again.

### "Error: Secret not found: ACT_AUTH_KEY"
Run `npx wrangler secret put ACT_AUTH_KEY` and paste the API key.

### Map shows but no buses appear
1. Open browser dev tools (F12)
2. Go to Console tab
3. Look for red error messages
4. Common issues:
   - API key not set correctly
   - ACT Transport API might be down temporarily

### "Error 1101: Worker threw exception"
Check the logs:
```bash
npx wrangler tail
```
This shows live logs from your worker.

### Need to delete and start over
```bash
npx wrangler delete act-bus-tracker
```
Then run through steps 4-5 again.

---

## Costs

**Free tier includes:**
- 100,000 requests per day
- Unlimited deployments
- No credit card required

For personal use, you'll never hit these limits.

---

## Summary of Commands

```bash
# One-time setup
cd /home/kali/act-bus-tracker-worker
npm install
npx wrangler login
npx wrangler secret put ACT_AUTH_KEY

# Deploy (run anytime you make changes)
npm run deploy

# Local development
npm run dev

# View live logs
npx wrangler tail

# Delete the worker
npx wrangler delete act-bus-tracker
```
