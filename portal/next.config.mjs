// Routing to team apps lives in proxy.js, which reads config/apps.json on each
// request. Nothing about the team apps is fixed at build time.
export default {
  output: 'standalone',
};
