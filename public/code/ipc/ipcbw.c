// Bulk throughput between two processes: TOTAL bytes in CHUNK-sized writes.
// usage: ipcbw <mechanism> [chunk]   mechanisms: pipe pipe-1M unix-stream tcp-loopback posix-mq shm-ring
// build: gcc -O2 -o ipcbw ipcbw.c
#define _GNU_SOURCE
#include <fcntl.h>
#include <mqueue.h>
#include <netinet/in.h>
#include <sched.h>
#include <stdatomic.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/socket.h>
#include <sys/uio.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>
#define TOTAL (4ull << 30)
static void die(const char *s) { perror(s); exit(1); }
static void pin(int c) { cpu_set_t s; CPU_ZERO(&s); CPU_SET(c, &s); sched_setaffinity(0, sizeof s, &s); }
static double now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec + t.tv_nsec / 1e9; }
int main(int argc, char **argv) {
	const char *m = argv[1]; size_t chunk = argc > 2 ? strtoul(argv[2], 0, 0) : 65536;
	int fd[2]; mqd_t q = 0; char *ring = NULL; _Atomic uint64_t *head = NULL, *tail = NULL;
	size_t slots = 16;
	if (!strncmp(m, "pipe", 4)) { if (pipe(fd)) die("pipe"); if (!strcmp(m, "pipe-1M")) fcntl(fd[1], F_SETPIPE_SZ, 1 << 20); }
	else if (!strcmp(m, "unix-stream")) socketpair(AF_UNIX, SOCK_STREAM, 0, fd);
	else if (!strcmp(m, "tcp-loopback")) {
		int l = socket(AF_INET, SOCK_STREAM, 0); struct sockaddr_in a = { .sin_family = AF_INET, .sin_addr.s_addr = htonl(INADDR_LOOPBACK) };
		socklen_t al = sizeof a; bind(l, (void *)&a, sizeof a); getsockname(l, (void *)&a, &al); listen(l, 1);
		fd[1] = socket(AF_INET, SOCK_STREAM, 0); if (connect(fd[1], (void *)&a, sizeof a)) die("connect"); fd[0] = accept(l, 0, 0);
	}
	else if (!strcmp(m, "posix-mq")) {
		struct mq_attr at = { .mq_maxmsg = 10, .mq_msgsize = chunk };
		mq_unlink("/ipcbw"); q = mq_open("/ipcbw", O_RDWR | O_CREAT, 0600, &at); if (q < 0) die("mq_open"); mq_unlink("/ipcbw");
	}
	else if (!strcmp(m, "shm-ring")) {
		char *p = mmap(0, 4096 + slots * chunk, PROT_READ | PROT_WRITE, MAP_SHARED | MAP_ANONYMOUS, -1, 0);
		head = (void *)p; tail = (void *)(p + 64); ring = p + 4096;
	}
	char *buf = aligned_alloc(4096, chunk); memset(buf, 'x', chunk);
	uint64_t n = TOTAL / chunk;
	pid_t c = fork();
	if (c == 0) {          /* receiver */
		pin(4); uint64_t got = 0;
		if (!strcmp(m, "posix-mq")) { for (uint64_t i = 0; i < n; i++) if (mq_receive(q, buf, chunk, 0) < 0) die("recv"); }
		else if (ring) { for (uint64_t i = 0; i < n; i++) { while (atomic_load_explicit(head, memory_order_acquire) == i) __builtin_ia32_pause(); memcpy(buf, ring + (i % slots) * chunk, chunk); atomic_store_explicit(tail, i + 1, memory_order_release); } }
		else { close(fd[1]); while (got < TOTAL) { ssize_t r = read(fd[0], buf, chunk); if (r <= 0) die("read"); got += r; } }
		_exit(0);
	}
	pin(2);
	double t0 = now();
	if (!strcmp(m, "posix-mq")) { for (uint64_t i = 0; i < n; i++) if (mq_send(q, buf, chunk, 0)) die("send"); }
	else if (ring) { for (uint64_t i = 0; i < n; i++) { while (i - atomic_load_explicit(tail, memory_order_acquire) >= slots) __builtin_ia32_pause(); memcpy(ring + (i % slots) * chunk, buf, chunk); atomic_store_explicit(head, i + 1, memory_order_release); } }
	else { for (uint64_t i = 0; i < n; i++) { size_t off = 0; while (off < chunk) { ssize_t w = write(fd[1], buf + off, chunk - off); if (w <= 0) die("write"); off += w; } } }
	waitpid(c, 0, 0);
	double t = now() - t0;
	printf("%-13s chunk %7zu  %6.2f GB/s\n", m, chunk, TOTAL / t / 1e9);
	return 0;
}
