# Snake Party

Private snake.io-style games for your group. The host screen shows a QR code; players scan it, type their name and join. Only people with the code can get in.

## Run on your computer
    npm install
    npm start
Then open http://localhost:3000 (phones on the same Wi-Fi can join via your computer's IP).

## Put it online (Render, free)
1. Upload this folder to a new GitHub repository.
2. On render.com: New > Web Service > pick the repo. Build command `npm install`, start command `npm start`, plan Free.
3. Open the site, press **Create a private game**, and show the host page on a projector.

Note: Render's free plan sleeps after 15 minutes without visitors; the first visit takes about 30-60 seconds to wake it. Open the site a minute before you play.

## How it works
- Host page: QR code, player list (remove people with ×), round length, lock toggle, Start, live map and leaderboard, results podium.
- Player page: name, waiting room, then the game on the phone. Drag to steer, hold the ⚡ button to boost. If a phone disconnects it rejoins with the same name.
- Longest snake at the end of the round wins (best length in the round counts, so dying late doesn't erase your score).
