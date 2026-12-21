-- Run once as a MariaDB admin user. Local development only.
CREATE DATABASE IF NOT EXISTS hackathon CHARACTER SET utf8mb4;
CREATE USER IF NOT EXISTS 'app'@'localhost' IDENTIFIED BY 'app';
CREATE USER IF NOT EXISTS 'app'@'127.0.0.1' IDENTIFIED BY 'app';
GRANT ALL PRIVILEGES ON hackathon.* TO 'app'@'localhost';
GRANT ALL PRIVILEGES ON hackathon.* TO 'app'@'127.0.0.1';
