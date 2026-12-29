/** Keep SQL fixtures on the same isolated local stack as the browser and REST client. */
const project = process.env.MONEYTAG_TEST_PROJECT ?? "moneyflow";
if (!/^[a-z0-9][a-z0-9_-]*$/.test(project)) throw new Error("Invalid local test project");
export const localDatabaseContainer = "supabase_db_" + project;
