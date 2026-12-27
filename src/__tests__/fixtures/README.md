# Import fixtures

Small synthetic files with known answers. They are not real flights and contain no real locations.
The answers are in `../fixtures.test.ts`.

Files that start with `known-` show bugs that are not fixed yet. Their tests are marked `test.fails`,
so the suite will fail as soon as the bug is fixed. When that happens, change `test.fails` to `test`.
