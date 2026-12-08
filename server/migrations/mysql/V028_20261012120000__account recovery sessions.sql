CREATE TABLE account_recovery_verifications (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    jti CHAR(36) NOT NULL UNIQUE,
    method ENUM('email', 'phone') NOT NULL,
    contact_hash CHAR(64) NOT NULL,
    dial_code_id SMALLINT NULL,
    verification_token_hash CHAR(64) NOT NULL,
    request_ip VARCHAR(45) NOT NULL,
    failed_attempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
    expires_at DATETIME NOT NULL,
    confirmed_at DATETIME NULL,
    consumed_at DATETIME NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_account_recovery_verification_dial_code
        FOREIGN KEY (dial_code_id) REFERENCES dial_codes(id),
    INDEX idx_account_recovery_verification_contact (method, contact_hash),
    INDEX idx_account_recovery_verification_expiry (expires_at),
    INDEX idx_account_recovery_verification_ip (request_ip, created_at)
);

CREATE TABLE account_recovery_sessions (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    verification_id BIGINT NOT NULL,
    token_hash CHAR(64) NOT NULL UNIQUE,
    method ENUM('email', 'phone') NOT NULL,
    contact_hash CHAR(64) NOT NULL,
    dial_code_id SMALLINT NULL,
    device_info TEXT NOT NULL,
    ip_address VARCHAR(45) NOT NULL,
    finger_print VARCHAR(255) NOT NULL,
    expires_at DATETIME NOT NULL,
    consumed_at DATETIME NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_account_recovery_session_verification
        FOREIGN KEY (verification_id)
        REFERENCES account_recovery_verifications(id)
        ON DELETE CASCADE,
    CONSTRAINT fk_account_recovery_session_dial_code
        FOREIGN KEY (dial_code_id) REFERENCES dial_codes(id),
    INDEX idx_account_recovery_session_expiry (expires_at)
);

CREATE TABLE account_recovery_candidates (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    session_id BIGINT NOT NULL,
    user_id BIGINT NOT NULL,
    account_ref_hash CHAR(64) NOT NULL UNIQUE,
    expires_at DATETIME NOT NULL,
    selected_at DATETIME NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT fk_account_recovery_candidate_session
        FOREIGN KEY (session_id)
        REFERENCES account_recovery_sessions(id)
        ON DELETE CASCADE,
    CONSTRAINT fk_account_recovery_candidate_user
        FOREIGN KEY (user_id)
        REFERENCES user_authentication(id)
        ON DELETE CASCADE,
    UNIQUE KEY uq_account_recovery_candidate_session_user (session_id, user_id),
    INDEX idx_account_recovery_candidate_expiry (expires_at)
);

ALTER TABLE password_reset_tokens
    ADD COLUMN recovery_session_id BIGINT NULL AFTER verification_id,
    ADD CONSTRAINT fk_password_reset_recovery_session
        FOREIGN KEY (recovery_session_id)
        REFERENCES account_recovery_sessions(id)
        ON DELETE SET NULL;
