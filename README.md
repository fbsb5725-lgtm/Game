# STILL VR public server

This is the whole game plus the server that lets anyone with the link play together.

## Put it online with Render (free to start)

1. Make a GitHub account at github.com and a Render account at render.com.
2. On GitHub, make a new repository and upload everything in this folder (keep `index.html` inside the `public` folder).
3. On Render, choose **New > Blueprint** and pick that repository. The settings are already in `render.yaml`.
4. When it finishes, Render gives you a web address. That is your public link.

## Become the owner

1. On Render, open your service and go to **Environment**. Copy the value of `OWNER_KEY`. Keep it secret.
2. In your headset, open `https://YOUR-ADDRESS/#owner-YOUR_KEY` one time. That browser is now the owner.

Anyone who has the key gets your ban hammer. If it leaks, change `OWNER_KEY` on Render.

## Good to know

- 6 servers with 10 players each.
- The free plan goes to sleep when nobody is playing and takes about a minute to wake up.
- The free plan also forgets saved files when it restarts, so **bans are lost**. To keep them, use a paid plan with a disk and set `DATA_DIR` to the disk's folder.
- Reports are saved in `reports.log`, next to the bans.
- Players get random names, so nobody can type a rude one.
- Voices are passed along live and never recorded.
- Bans go by browser and internet address, so a determined person can get around one.

## Try it on a computer

`npm install`, then `npm start`, then open http://localhost:8080
