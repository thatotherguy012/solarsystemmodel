@echo off
if not exist "%~dp0full-edition\SolarSystem.html" (
  echo The full edition has not been built on this computer yet.
  echo Open a terminal in this folder and run:  npm run maps   then   npm run build:full
  echo Until then, use "Launch Solar System.cmd" for the light edition.
  pause
  exit /b 1
)
start "" "%~dp0full-edition\SolarSystem.html"
