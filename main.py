
from fastapi import FastAPI

# Creating the FastAPI application
app = FastAPI(
    title="SecureCycle API",
    description="Backend for SecureCycle e-waste tracking platform",
    version="1.0.0"
)

# Home route
@app.get("/")
def home():
    return {
        "message": "Welcome to SecureCycle Backend",
        "project": "SecureCycle"
    }

# Health check route
@app.get("/health")
def health():
    return {
        "status": "running",
        "message": "SecureCycle backend is working properly"
    }
