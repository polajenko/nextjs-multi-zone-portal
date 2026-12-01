// Routing to team apps lives in proxy.js, which reads config/apps.json on each
// request. Nothing about the team apps is fixed at build time.
export default {
  output: 'standalone',
  experimental: {
    // API calls, JS files and in-app navigation are forwarded by Next itself.
    // A team app that stops answering gets cut off after 10s instead of 30s.
    proxyTimeout: 10000,
  },
};
