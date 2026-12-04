-- BALLHOG database schema (MySQL 5.7+ / 8.x)
CREATE DATABASE IF NOT EXISTS ballhog CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE ballhog;

-- Use a limited account for the app instead of root:
-- CREATE USER 'ballhog_app'@'localhost' IDENTIFIED BY 'change_me';
-- GRANT SELECT, INSERT, UPDATE, DELETE, CREATE ON ballhog.* TO 'ballhog_app'@'localhost';

CREATE TABLE IF NOT EXISTS users (
  id            INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name          VARCHAR(80)  NOT NULL,
  email         VARCHAR(120) NOT NULL UNIQUE,
  phone         VARCHAR(15)  NOT NULL,
  password_hash VARCHAR(100) NOT NULL,          -- bcrypt hash, never plain text
  role          ENUM('user','admin') NOT NULL DEFAULT 'user',
  created_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS courts (
  id             INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name           VARCHAR(80)  NOT NULL,
  location       VARCHAR(160) NOT NULL,
  description    VARCHAR(255) NOT NULL DEFAULT '',
  price_per_hour DECIMAL(8,2) NOT NULL,
  open_hour      TINYINT UNSIGNED NOT NULL DEFAULT 6,    -- 24h clock
  close_hour     TINYINT UNSIGNED NOT NULL DEFAULT 22,
  is_active      TINYINT(1) NOT NULL DEFAULT 1
) ENGINE=InnoDB;

-- One row = one hour slot. The unique key blocks double booking at the DB level.
-- active_flag is NULL for cancelled rows, so a cancelled slot can be booked again.
CREATE TABLE IF NOT EXISTS reservations (
  id               INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id          INT UNSIGNED NOT NULL,
  court_id         INT UNSIGNED NOT NULL,
  reservation_date DATE NOT NULL,
  start_hour       TINYINT UNSIGNED NOT NULL,
  price            DECIMAL(8,2) NOT NULL,
  status           ENUM('confirmed','cancelled') NOT NULL DEFAULT 'confirmed',
  created_at       TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  active_flag      TINYINT GENERATED ALWAYS AS (IF(status = 'confirmed', 1, NULL)) STORED,
  UNIQUE KEY uq_slot (court_id, reservation_date, start_hour, active_flag),
  KEY idx_user_date (user_id, reservation_date),
  CONSTRAINT fk_res_user  FOREIGN KEY (user_id)  REFERENCES users(id)  ON DELETE CASCADE,
  CONSTRAINT fk_res_court FOREIGN KEY (court_id) REFERENCES courts(id) ON DELETE CASCADE
) ENGINE=InnoDB;

INSERT INTO courts (name, location, description, price_per_hour, open_hour, close_hour) VALUES
('Barangay Covered Court A', 'Poblacion Covered Court', 'Covered full court with scoreboard. Good for barkada games.', 350.00, 6, 22),
('Riverside Open Court', 'Riverside Sports Park', 'Outdoor full court with night lights.', 250.00, 6, 21),
('Hardwood Indoor Arena', 'Greenfield Sports Complex', 'Air-conditioned indoor hardwood court with bleachers.', 800.00, 8, 23);
