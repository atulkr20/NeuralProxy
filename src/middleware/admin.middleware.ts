import { Request, Response, NextFunction } from 'express';

// Only someone who knows ADMIN_SECRET can manage API keys
export function adminMiddleware(req: Request, res: Response, next: NextFunction) {
    const adminSecret = process.env.ADMIN_SECRET;

    // If the secret is not set, block everyone instead of allowing everyone
    if (!adminSecret || req.headers['authorization'] !== `Bearer ${adminSecret}`) {
        res.status(401).json({ error: 'Admin access only' });
        return;
    }

    next();
}

