// Metro: the app shares the typed API client and the design tokens with the web apps
// (packages/api-client, packages/ui/src/tokens.ts) without joining the npm workspaces.
const path = require('node:path');
const { getDefaultConfig } = require('expo/metro-config');

const root = path.resolve(__dirname, '..');
const config = getDefaultConfig(__dirname);

config.watchFolders = [path.join(root, 'packages')];
config.resolver.extraNodeModules = {
  '@educonnect/api-client': path.join(root, 'packages/api-client'),
  '@educonnect/ui': path.join(root, 'packages/ui'),
};
// Shared files must resolve React and friends from this app only, never from the web
// workspaces' node_modules above them (a second React breaks hooks).
config.resolver.nodeModulesPaths = [path.join(__dirname, 'node_modules')];
const packagesDir = path.join(root, 'packages') + path.sep;
const appEntry = path.join(__dirname, 'package.json');
config.resolver.resolveRequest = (context, moduleName, platform) => {
  const bare = !moduleName.startsWith('.') && !path.isAbsolute(moduleName);
  if (bare && context.originModulePath.startsWith(packagesDir)) {
    return context.resolveRequest({ ...context, originModulePath: appEntry }, moduleName, platform);
  }
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = config;
