import { Sequelize, DataTypes } from "sequelize";
import LessonProgressModel from "../src/academy/academy.model.js";

/**
 * Idempotent migration: creates the LessonProgress table (Academy lesson
 * progress). Safe to re-run; only creates tables that don't exist.
 * Usage: node backend/migrations/run-academy-migration.js --storage <path>
 */
async function run({ storage }) {
    const sequelize = new Sequelize({ dialect: "sqlite", storage, logging: false });
    const LessonProgress = LessonProgressModel(sequelize, DataTypes);
    await LessonProgress.sync({ alter: false });
    await sequelize.close();
    console.log("Academy migration: LessonProgress table ensured.");
}

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.split("=")));
if (!args.storage) {
    console.error("Usage: node run-academy-migration.js --storage <path>");
    process.exit(1);
}
run({ storage: args.storage }).catch((err) => {
    console.error("Academy migration failed:", err);
    process.exit(1);
});
