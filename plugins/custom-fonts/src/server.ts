import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { fontsRpcContract } from "./contract";
import { enumerateSystemFonts, type SystemFontsResult } from "./system-fonts";

export default async function fontsPlugin(bb: BbPluginApi): Promise<void> {
  let cached: SystemFontsResult | null = null;

  bb.rpc.register(fontsRpcContract, {
    async listSystemFonts(input) {
      if (cached && !input?.refresh) {
        return cached;
      }
      cached = await enumerateSystemFonts();
      return cached;
    },
  });

  bb.log.info("Custom Fonts plugin loaded; typography preferences are stored per client.");
}
