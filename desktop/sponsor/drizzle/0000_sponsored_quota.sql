CREATE TABLE `daily_usage` (
	`day` text NOT NULL,
	`device` text NOT NULL,
	`calls` integer NOT NULL,
	PRIMARY KEY(`day`, `device`)
);
