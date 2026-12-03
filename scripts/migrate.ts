import { loadEnvConfig } from "@next/env";
import { openDatabase } from "../src/lib/db";
import { databaseFile } from "../src/lib/db/paths";

loadEnvConfig(process.cwd(), true);
try {
  const { client } = openDatabase();
  client.close();
  console.info(`SQLite 迁移完成：${databaseFile()}`);
} catch (error) {
  console.error("SQLite 迁移失败。请检查数据目录权限和迁移文件。", error);
  process.exitCode = 1;
}
