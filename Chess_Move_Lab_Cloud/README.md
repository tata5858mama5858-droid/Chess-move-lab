# Chess Move Lab — cloud engine edition

The chess engine runs on the hosted server, not in the visitor's browser. The browser sends the current position (FEN) to `/api/analyze`; the server runs Stockfish and returns its evaluation and best move. The user's computer only renders the website and handles the board interface.

## Deploy it

This project is ready for a Docker-based cloud web service.

1. Create a GitHub repository and upload **all files in this folder**.
2. In Render, choose **New → Blueprint** and connect that repository. Render reads `render.yaml` and builds the included `Dockerfile`.
3. Wait for the first deployment to finish, then open the public `onrender.com` address shown by Render.
4. The status at the top should say **Cloud Stockfish ready**.

You can also create a Render **Web Service** manually and select the repository with the Docker runtime. Keep the included `Dockerfile` as the build source.

## What runs where?

- **Cloud server:** Stockfish 15.1 from Debian's package repository, launched for each analysis request.
- **Browser:** chessboard display, legal-move interface, move history, and communication with the server.
- **Network:** The browser needs an internet connection to reach the hosted server and load the chess.js rules library.

No local Python, Node.js, Stockfish installation, or local engine worker is needed on the player's PC. The hosting service must remain deployed for the bot to work. A free hosting plan may pause an inactive service, so the first request after a pause can take longer.

## Settings

- Default search depth: 11 (server accepts depth 8–15).
- Bot strength: Stockfish Skill Level 0–20, selected in the page.
- Server engine path: `/usr/games/stockfish` (override with `STOCKFISH_PATH`).
- Server port: supplied by the host through `PORT`.

## Local development

The site is intentionally packaged for cloud hosting. Running `npm start` locally would also run Stockfish on that computer, so use the deployed URL when you want the engine to stay off your device.
