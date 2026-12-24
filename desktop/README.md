# PerSend for Windows

A desktop window for the PerSend web app (Electron). It is kept outside the npm workspaces so server deploys don't install Electron.

```powershell
npm install
npm start          # run against the live site
npm test
npm run dist       # installer in dist\
```

Set `PERSEND_URL` (for example `http://localhost:3000`) before `npm start` to use another server.

It opens at sign-in, stays in the tray when the window is closed (quit from the tray icon), and asks which screen or window to share in a call.

The installer is not code-signed, so Windows SmartScreen warns when it is first run.
