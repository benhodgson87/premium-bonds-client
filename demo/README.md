# Browser demo

The demo runs all four public client methods and displays the returned objects as formatted JSON. It starts in sample mode with fictional data.

## Run a live lookup locally

From the repository root, run:

```sh
npm ci
npm run demo
```

Open `http://127.0.0.1:4173`, select **Live NS&I lookup**, and enter your holder number. The server listens on loopback and forwards the form to NS&I. If your machine requires an HTTP proxy, run the demo with the environment proxy enabled for Node.

## Publish to GitHub Pages

Once the repository is public, select **GitHub Actions** under **Settings → Pages → Build and deployment → Source**. The **Deploy demo to GitHub Pages** workflow publishes on relevant pushes to `main` and supports manual runs from the Actions tab.

The Pages deployment defaults to sample mode. NS&I does not provide a browser-accessible CORS response for the Pages origin. To enable live mode, set the repository Actions variable `DEMO_ENDPOINT` to an HTTPS relay you control and rerun the workflow. The relay must accept the same form-encoded POST as NS&I and return the upstream status, content type, and response body. Allow the Pages origin in its CORS response. Requests in live mode send the holder number through that relay.
