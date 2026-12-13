const { getDefaultConfig } = require('expo/metro-config')
const config = getDefaultConfig(__dirname)
// Shared schema modules must use the mobile type constructors too. Desktop stays on 8.30.
config.resolver.resolveRequest = (context, name, platform) => context.resolveRequest(context,
  name === '@evolu/common' || name.startsWith('@evolu/common/')
    ? name.replace('@evolu/common', '@evolu/common-mobile') : name, platform)
module.exports = config
