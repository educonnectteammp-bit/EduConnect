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

// Everything EXPO_PUBLIC_ is compiled into the app every phone downloads: refuse server
// secrets such as the Groq key (A-208). Same rule as packages/api-client/src/publicEnv.ts
// (its tests cover it); kept in plain JavaScript because Metro loads this file as is.
const SECRET_NAME = /GROQ|SERVICE_ROLE|SECRET|PRIVATE|PASSWORD|DATABASE_URL|API_KEY/i;
const SECRET_VALUE =
  /^(gsk_|sk-|sk_live_|-----BEGIN)|^eyJ[\w-]+\.eyJ[\w-]+\.|"role"\s*:\s*"service_role"|^postgres(ql)?:\/\//;
const secretLooking = Object.entries(process.env)
  .filter(([name, value]) => name.startsWith('EXPO_PUBLIC_') && value)
  .filter(
    ([name, value]) =>
      SECRET_VALUE.test(String(value).trim()) ||
      (SECRET_NAME.test(name) && !/SUPABASE_ANON_KEY$/.test(name)),
  )
  .map(([name]) => name);
if (secretLooking.length) {
  throw new Error(
    `These public settings look like server secrets and would be shipped in the app: ${secretLooking.join(', ')}. Keep keys such as GROQ_API_KEY on the API server only.`,
  );
}

module.exports = config;
