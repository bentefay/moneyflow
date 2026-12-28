import type { InferValue, Message } from "@optique/core";
import { argument, command, constant, message, object, or, string } from "@optique/core";

const lifecycle = <const Name extends "start" | "stop" | "reset">(
    name: Name,
    description: Message
) => command(name, object({ command: constant("db"), lifecycle: constant(name) }), { description });

export const dbCommand = command(
    "db",
    or(
        lifecycle("start", message`Starts the local Supabase stack`),
        lifecycle("stop", message`Stops the local Supabase stack`),
        lifecycle(
            "reset",
            message`Recreates the local database from the migrations, discarding its data`
        ),
        command("schema-export", object({ command: constant("db-schema-export") }), {
            description: message`Exports the local schema to a temporary directory for review`
        }),
        command("schema-check", object({ command: constant("db-schema-check") }), {
            description: message`Fails if supabase/schemas differs from migration history`
        }),
        command(
            "migration",
            object({
                command: constant("db-migration"),
                name: argument(string({ metavar: "NAME", pattern: /^[a-z][a-z0-9_]*$/ }))
            }),
            {
                description: message`Generates a migration from supabase/schemas without applying it`
            }
        ),
        command("types", object({ command: constant("db-types") }), {
            description: message`Regenerates src/lib/supabase/database.types.ts from the local database`
        })
    ),
    { description: message`Manages the local Supabase stack` }
);

export const db = async (parsed: InferValue<typeof dbCommand>) => {
    const supabase = await import("../lib/supabase");
    switch (parsed.command) {
        case "db":
            return supabase.runDatabase(parsed.lifecycle);
        case "db-types":
            return supabase.generateDatabaseTypes();
        case "db-schema-export":
            return supabase.exportSchema();
        case "db-schema-check":
            return supabase.checkSchema();
        case "db-migration":
            return supabase.generateMigration(parsed.name);
    }
};
