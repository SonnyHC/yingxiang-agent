import { integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const dailyUsage = sqliteTable('daily_usage', {
  day: text('day').notNull(),
  device: text('device').notNull(),
  calls: integer('calls').notNull(),
}, table => [primaryKey({ columns: [table.day, table.device] })]);
