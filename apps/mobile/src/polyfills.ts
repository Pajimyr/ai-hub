import { getRandomValues } from "expo-crypto"
import { installPolyfills } from "@evolu/react-native-polyfills/polyfills"
// Only JS polyfills from the pre-addon package. No quick-crypto/native Evolu imports.
Object.defineProperty(globalThis, "crypto", { configurable: true, value: { getRandomValues } })
installPolyfills()
