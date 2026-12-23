// Round-trip latency of Linux IPC mechanisms: two processes, ping-pong of a small message.
// usage: ipclat <mechanism> [iterations] [cpuA cpuB]      THREADS=1 ipclat ...  uses two threads instead of fork()
// mechanisms: pipe unix-stream unix-dgram unix-seqpacket tcp-loopback udp-loopback posix-mq sysv-msg
//             eventfd futex signal shm-spin   (shm-spin needs two different CPUs)
// build: gcc -O2 -o ipclat ipclat.c -lpthread
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <linux/futex.h>
#include <mqueue.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <sched.h>
#include <signal.h>
#include <stdatomic.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/eventfd.h>
#include <sys/mman.h>
#include <sys/msg.h>
#include <sys/socket.h>
#include <sys/syscall.h>
#include <sys/wait.h>
#include <sys/resource.h>
#include <pthread.h>
#include <time.h>
#include <unistd.h>

#define MSG 64
static int N = 200000, WARM = 20000;
static char buf[MSG];
static void die(const char *s) { perror(s); exit(1); }
static void pin(int cpu) { cpu_set_t s; CPU_ZERO(&s); CPU_SET(cpu, &s); if (sched_setaffinity(0, sizeof s, &s)) die("affinity"); }
static uint64_t now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec * 1000000000ull + t.tv_nsec; }
static int cmp(const void *a, const void *b) { uint64_t x = *(uint64_t *)a, y = *(uint64_t *)b; return x < y ? -1 : x > y; }

/* each mechanism: setup() before fork, then ping (parent) / pong (child) per iteration */
static int fd[4];                 /* generic descriptors */
static mqd_t mq[2];
static int msqid;
static _Atomic uint32_t *shm;     /* futex/spin word */
static sigset_t ss;
static pid_t peer;
static const char *mech;

static void xwrite(int f, size_t n) { if (write(f, buf, n) != (ssize_t)n) die("write"); }
static void w8(int f, uint64_t *v) { if (write(f, v, 8) != 8) die("write"); }
static void r8(int f, uint64_t *v) { if (read(f, v, 8) != 8) die("read"); }
static void xread(int f, size_t n) { size_t got = 0; while (got < n) { ssize_t r = read(f, buf + got, n - got); if (r <= 0) die("read"); got += r; } }
static long futex(_Atomic uint32_t *a, int op, uint32_t v) { return syscall(SYS_futex, a, op, v, NULL, NULL, 0); }

static void setup(void) {
	if (!strcmp(mech, "pipe")) { if (pipe(fd) || pipe(fd + 2)) die("pipe"); }
	else if (!strcmp(mech, "unix-stream")) { if (socketpair(AF_UNIX, SOCK_STREAM, 0, fd)) die("sp"); }
	else if (!strcmp(mech, "unix-dgram")) { if (socketpair(AF_UNIX, SOCK_DGRAM, 0, fd)) die("sp"); }
	else if (!strcmp(mech, "unix-seqpacket")) { if (socketpair(AF_UNIX, SOCK_SEQPACKET, 0, fd)) die("sp"); }
	else if (!strcmp(mech, "tcp-loopback") || !strcmp(mech, "udp-loopback")) {
		int tcp = mech[0] == 't';
		int l = socket(AF_INET, tcp ? SOCK_STREAM : SOCK_DGRAM, 0), one = 1;
		struct sockaddr_in a = { .sin_family = AF_INET, .sin_addr.s_addr = htonl(INADDR_LOOPBACK) };
		socklen_t al = sizeof a;
		if (bind(l, (void *)&a, sizeof a) || getsockname(l, (void *)&a, &al)) die("bind");
		int c = socket(AF_INET, tcp ? SOCK_STREAM : SOCK_DGRAM, 0);
		if (tcp) {
			listen(l, 1); if (connect(c, (void *)&a, sizeof a)) die("connect");
			fd[1] = accept(l, NULL, NULL); close(l); fd[0] = c;
			setsockopt(fd[0], IPPROTO_TCP, TCP_NODELAY, &one, sizeof one);
			setsockopt(fd[1], IPPROTO_TCP, TCP_NODELAY, &one, sizeof one);
		} else {
			struct sockaddr_in b = a; b.sin_port = 0;
			if (bind(c, (void *)&b, sizeof b)) die("bind2");
			al = sizeof b; getsockname(c, (void *)&b, &al);
			if (connect(c, (void *)&a, sizeof a) || connect(l, (void *)&b, sizeof b)) die("connect");
			fd[0] = c; fd[1] = l;
		}
	}
	else if (!strcmp(mech, "posix-mq")) {
		struct mq_attr at = { .mq_maxmsg = 10, .mq_msgsize = MSG };
		mq_unlink("/ipclat-a"); mq_unlink("/ipclat-b");
		mq[0] = mq_open("/ipclat-a", O_RDWR | O_CREAT, 0600, &at);
		mq[1] = mq_open("/ipclat-b", O_RDWR | O_CREAT, 0600, &at);
		if (mq[0] < 0 || mq[1] < 0) die("mq_open");
		mq_unlink("/ipclat-a"); mq_unlink("/ipclat-b");   /* name gone; the queues live while open */
	}
	else if (!strcmp(mech, "sysv-msg")) { msqid = msgget(IPC_PRIVATE, IPC_CREAT | 0600); if (msqid < 0) die("msgget"); }
	else if (!strcmp(mech, "eventfd")) { fd[0] = eventfd(0, 0); fd[1] = eventfd(0, 0); }
	else if (!strcmp(mech, "futex") || !strcmp(mech, "shm-spin")) {
		shm = mmap(NULL, 4096, PROT_READ | PROT_WRITE, MAP_SHARED | MAP_ANONYMOUS, -1, 0);
		if (shm == MAP_FAILED) die("mmap");
	}
	else if (!strcmp(mech, "signal")) {
		sigemptyset(&ss); sigaddset(&ss, SIGRTMIN); sigprocmask(SIG_BLOCK, &ss, NULL);
	}
	else { fprintf(stderr, "unknown %s\n", mech); exit(2); }
}

struct sm { long t; char d[MSG]; };
static void ping(int child) {      /* child == 0: parent sends then waits; child == 1: waits then answers */
	if (!strcmp(mech, "pipe")) {
		if (!child) { xwrite(fd[1], MSG); xread(fd[2], MSG); } else { xread(fd[0], MSG); xwrite(fd[3], MSG); }
	} else if (!strncmp(mech, "unix", 4) || strstr(mech, "loopback")) {
		int f = fd[child];
		if (!child) { xwrite(f, MSG); xread(f, MSG); } else { xread(f, MSG); xwrite(f, MSG); }
	} else if (!strcmp(mech, "posix-mq")) {
		/* mq[0] carries ping, mq[1] carries pong */
		if (!child) { if (mq_send(mq[0], buf, MSG, 0)) die("send"); if (mq_receive(mq[1], buf, MSG, NULL) < 0) die("recv"); }
		else { if (mq_receive(mq[0], buf, MSG, NULL) < 0) die("recv"); if (mq_send(mq[1], buf, MSG, 0)) die("send"); }
	} else if (!strcmp(mech, "sysv-msg")) {
		static struct sm m;
		if (!child) { m.t = 1; if (msgsnd(msqid, &m, MSG, 0)) die("msgsnd"); if (msgrcv(msqid, &m, MSG, 2, 0) < 0) die("msgrcv"); }
		else { if (msgrcv(msqid, &m, MSG, 1, 0) < 0) die("msgrcv"); m.t = 2; if (msgsnd(msqid, &m, MSG, 0)) die("msgsnd"); }
	} else if (!strcmp(mech, "eventfd")) {
		uint64_t v = 1;
		if (!child) { w8(fd[0], &v); r8(fd[1], &v); } else { r8(fd[0], &v); w8(fd[1], &v); }
	} else if (!strcmp(mech, "futex")) {   /* shared word: 1 = ping posted, 2 = pong posted */
		if (!child) {
			atomic_store(shm, 1); futex(shm, FUTEX_WAKE, 1);
			while (atomic_load(shm) != 2) futex(shm, FUTEX_WAIT, 1);
		} else {
			while (atomic_load(shm) != 1) futex(shm, FUTEX_WAIT, atomic_load(shm));
			atomic_store(shm, 2); futex(shm, FUTEX_WAKE, 1);
		}
	} else if (!strcmp(mech, "shm-spin")) {
		if (!child) { atomic_store(shm, 1); while (atomic_load(shm) != 2) __builtin_ia32_pause(); }
		else { while (atomic_load(shm) != 1) __builtin_ia32_pause(); atomic_store(shm, 2); }
	} else if (!strcmp(mech, "signal")) {
		siginfo_t si;
		if (!child) { kill(peer, SIGRTMIN); sigwaitinfo(&ss, &si); } else { sigwaitinfo(&ss, &si); kill(peer, SIGRTMIN); }
	}
}

static int CB;
static void *child_thread(void *x) { (void)x; pin(CB); for (int i = 0; i < WARM + N; i++) ping(1); return NULL; }

int main(int argc, char **argv) {
	mech = argv[1];
	if (argc > 2) N = atoi(argv[2]);
	int ca = argc > 4 ? atoi(argv[3]) : 2, cb = argc > 4 ? atoi(argv[4]) : 4;
	setup();
	int threads = getenv("THREADS") != NULL;
	pid_t parent = getpid();
	pthread_t th;
	pid_t c = 1;
	CB = cb;
	if (threads) pthread_create(&th, NULL, child_thread, NULL); else c = fork();
	if (c == 0) {
		pin(cb); peer = parent;
		for (int i = 0; i < WARM + N; i++) ping(1);
		_exit(0);
	}
	pin(ca); peer = c;
	uint64_t *t = malloc(sizeof *t * N);
	for (int i = 0; i < WARM; i++) ping(0);
	uint64_t t0 = now();
	for (int i = 0; i < N; i++) { uint64_t a = now(); ping(0); t[i] = now() - a; }
	uint64_t tot = now() - t0;
	if (threads) pthread_join(th, NULL); else waitpid(c, NULL, 0);
	struct rusage ru, rc; getrusage(RUSAGE_SELF, &ru); getrusage(RUSAGE_CHILDREN, &rc);
	long cs = ru.ru_nvcsw + ru.ru_nivcsw + rc.ru_nvcsw + rc.ru_nivcsw;
	qsort(t, N, sizeof *t, cmp);
	printf("%-15s %s rtt mean %7.0f ns  p50 %6lu  p99 %6lu  max %7lu ns  ctxsw/rtt %.2f\n", mech, threads ? "thr " : "proc", (double)tot / N, t[N / 2], t[N * 99 / 100], t[N - 1], (double)cs / (N + WARM));
	return 0;
}
