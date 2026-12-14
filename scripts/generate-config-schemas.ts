/** Writes config/schema/*.schema.json (editor support) from the Zod schemas, which stay the source of truth. */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { locationListSchema, providersConfigSchema } from "@core/config";
import { projectConfigSchema } from "@domains/projects/domain/project-config.schema";

const out = resolve("config/schema");
const write = (name: string, schema: z.ZodType, title: string) => {
  const json = { title, ...z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }) };
  writeFileSync(resolve(out, name), `${JSON.stringify(json, null, 2)}\n`);
  console.log(`wrote config/schema/${name}`);
};
write("providers.schema.json", providersConfigSchema, "Lead Engine providers.yaml");
write("project.schema.json", projectConfigSchema, "Lead Engine project config (config/projects/<slug>.yaml)");
write(
  "location-list.schema.json",
  locationListSchema,
  "Lead Engine location list (config/locations/<name>.yaml)",
);
