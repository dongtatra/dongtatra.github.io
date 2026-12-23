// Costs without any wake-up: a null system call, and a write + read on the same pipe / socket / eventfd in one thread.
// build: gcc -O2 -o ipcbase ipcbase.c
#define _GNU_SOURCE
#include <stdio.h>
#include <stdint.h>
#include <time.h>
#include <unistd.h>
#include <sys/eventfd.h>
#include <sys/socket.h>
#include <sys/syscall.h>
#include <sched.h>
#include <stdlib.h>
#define CK(x) do { if ((x) < 0) { perror(#x); exit(1); } } while (0)
#define WR(f, b, n) do { if (write(f, b, n) != n) { perror("write"); exit(1); } } while (0)
#define RD(f, b, n) do { if (read(f, b, n) != n) { perror("read"); exit(1); } } while (0)
static uint64_t now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec * 1000000000ull + t.tv_nsec; }
#define N 1000000
int main(void) {
	cpu_set_t s; CPU_ZERO(&s); CPU_SET(2, &s); sched_setaffinity(0, sizeof s, &s);
	char b[64] = {0}; int p[2], u[2], e = eventfd(0, 0); uint64_t v = 1, t;
	CK(e); CK(pipe(p)); CK(socketpair(AF_UNIX, SOCK_STREAM, 0, u));
	for (int k = 0; k < 2; k++) {
		t = now(); for (int i = 0; i < N; i++) syscall(SYS_getppid); if (k) printf("null syscall (getppid)        %5.0f ns\n", (double)(now() - t) / N);
		t = now(); for (int i = 0; i < N; i++) { WR(p[1], b, 64); RD(p[0], b, 64); } if (k) printf("pipe write+read 64 B          %5.0f ns\n", (double)(now() - t) / N);
		t = now(); for (int i = 0; i < N; i++) { WR(u[0], b, 64); RD(u[1], b, 64); } if (k) printf("unix stream write+read 64 B   %5.0f ns\n", (double)(now() - t) / N);
		t = now(); for (int i = 0; i < N; i++) { WR(e, &v, 8); RD(e, &v, 8); } if (k) printf("eventfd write+read            %5.0f ns\n", (double)(now() - t) / N);
	}
	return 0;
}
