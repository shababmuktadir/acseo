CREATE TABLE IF NOT EXISTS topic_projects (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    website_name TEXT DEFAULT '',
    main_niche TEXT DEFAULT '',
    status TEXT DEFAULT 'Draft',
    total_score REAL DEFAULT 0,
    rating TEXT DEFAULT 'Very Poor',
    decision TEXT DEFAULT 'Reject',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS topic_step_data (
    project_id TEXT NOT NULL,
    step_num INTEGER NOT NULL,
    form_data TEXT NOT NULL,
    scores TEXT NOT NULL,
    step_score REAL DEFAULT 0,
    engine_notes TEXT DEFAULT '',
    updated_at TEXT NOT NULL,
    PRIMARY KEY (project_id, step_num),
    FOREIGN KEY (project_id) REFERENCES topic_projects(id) ON DELETE CASCADE
);
