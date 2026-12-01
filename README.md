# Plan vs executed dashboard

Public dashboard for the weekly plan vs executed metrics. The page is `index.html`. It reads `data.json`, which is rebuilt every day at 10:00 (Dublin time) from the "Dashboard feed" tab of the tracker sheet. Only that tab is published, so costs and the other tabs stay private.

Anyone with the page link can see the numbers. The feed link must stay published for the daily refresh to work.

## One-time setup

1. Open the tracker sheet and go to the "Dashboard feed" tab. Click File > Share > Publish to web.
2. Under Link, pick "Dashboard feed" in the first box (instead of "Entire document") and "Comma-separated values (.csv)" in the second box (instead of "Web page"). Click Publish, confirm, and copy the link.
3. On GitHub, create a new public repository, for example `metric-dashboard`. Keep the default settings.
4. Click Add file > Upload files. Upload `index.html`, `data.json`, `build-data.js` and `README.md`. Click Commit changes.
5. Click Add file > Create new file. In the name box type `.github/workflows/refresh.yml`. Paste in the contents of `refresh.yml`. Click Commit changes.
6. Go to Settings > Secrets and variables > Actions > Variables > New repository variable. Name: `FEED_CSV_URL`. Value: the link from step 2. Click Add variable.
7. Go to Settings > Pages. Under Build and deployment, set Source to "Deploy from a branch", Branch to `main`, folder `/ (root)`. Click Save.
8. Go to the Actions tab > Refresh dashboard data > Run workflow > Run workflow. Wait about a minute for the green tick.
9. Open `https://<your-github-username>.github.io/<repository-name>/`. That address is the dashboard link.

## Day to day

- The data refreshes every day at 10:00 Dublin time without any action.
- To refresh now: Actions tab > Refresh dashboard data > Run workflow.
- Weeks that should not be flagged are listed in `IGNORE_WEEKS` in `build-data.js`. Currently 2026-W02.

## Troubleshooting

- "FEED_CSV_URL is not set": step 6 is missing, or the variable name is different.
- "returned a web page, not CSV": repeat step 2 and choose Comma-separated values (.csv).
- Commit step fails with a permission error: go to Settings > Actions > General > Workflow permissions, choose Read and write permissions, and click Save.
