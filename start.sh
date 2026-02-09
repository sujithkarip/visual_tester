#!/bin/bash

# Colors for output
GREEN='\033[0;32m'
BLUE='\033[0;34m'
RED='\033[0;31m'
NC='\033[0m' # No Color

echo -e "${BLUE}========================================${NC}"
echo -e "${BLUE}  Starting Backend and Frontend${NC}"
echo -e "${BLUE}========================================${NC}"

# Function to cleanup background processes on exit
cleanup() {
    echo -e "\n${RED}Shutting down services...${NC}"
    kill $BACKEND_PID $FRONTEND_PID 2>/dev/null
    exit 0
}

# Trap SIGINT (Ctrl+C) and SIGTERM
trap cleanup SIGINT SIGTERM

# Start Backend
echo -e "\n${GREEN}[1/2] Starting Backend Server...${NC}"
cd backend
python3 server.py &
BACKEND_PID=$!
cd ..

# Wait a moment for backend to initialize
sleep 2

# Start Frontend
echo -e "\n${GREEN}[2/2] Starting Frontend Server...${NC}"
cd frontend
npm run dev &
FRONTEND_PID=$!
cd ..

echo -e "\n${BLUE}========================================${NC}"
echo -e "${GREEN}✓ Both services started successfully!${NC}"
echo -e "${BLUE}========================================${NC}"
echo -e "Backend:  ${GREEN}http://localhost:8000${NC}"
echo -e "Frontend: ${GREEN}http://localhost:5173${NC} (or check output above)"
echo -e "\n${RED}Press Ctrl+C to stop both services${NC}\n"

# Wait for both processes
wait $BACKEND_PID $FRONTEND_PID
