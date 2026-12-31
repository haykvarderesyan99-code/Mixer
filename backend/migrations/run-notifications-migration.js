import sqlite3 from "sqlite3";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { configureMigrationDatabase } from "./sqliteMigrationHelpers.js";

/**
 * Additive, idempotent migration for persistent notifications (Phase 4).
 * Never touches existing rows/tables. Safe to re-run.
 */
export function applyNotificationsMigration(databasePath) {
    return new Promise((resolve, reject) => {
        const db = new sqlite3.Database(databasePath, (openError) => {
            if (openError) return reject(openError);
            configureMigrationDatabase(db);
            db.serialize(() => {
                db.run(
                    `create table if not exists Notifications (
                        id integer primary key autoincrement,
                        userId integer not null references Users(id) on delete cascade on update cascade,
                        actorId integer references Users(id) on delete set null on update cascade,
                        type varchar(255) not null,
                        entityType varchar(255),
                        entityId varchar(255),
                        text varchar(500),
                        readAt datetime,
                        createdAt datetime not null,
                        updatedAt datetime not null
                    )`,
                    (e1) => {
            if (e1) return db.close(() => reject(e1));
            db.run("create index if not exists notifications_user_created_idx on Notifications(userId, createdAt)", (e2) => {
                    if (e2) return db.close(() => reject(e2));
                    db.run("create index if not exists notifications_user_read_idx on Notifications(userId, readAt)", (e3) => {
                        db.close((ce) => (e3 ? reject(e3) : ce ? reject(ce) : resolve()));
                    });
            });
                    },
                );
            });
        });
    });
}
