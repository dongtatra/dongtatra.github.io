// Limits and behaviour: pipe size, socket buffers, message boundaries, signal queueing, fd passing.
// build: gcc -O2 -o ipcfacts ipcfacts.c
#define _GNU_SOURCE
#include <fcntl.h>
#include <limits.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/resource.h>
#include <sys/select.h>
#include <sys/socket.h>
#include <sys/wait.h>
#include <unistd.h>
#include <errno.h>
static volatile sig_atomic_t usr1, rt;
static void h1(int s) { (void)s; usr1++; }
static void h2(int s) { (void)s; rt++; }
int main(void) {
	int p[2]; pipe(p);
	printf("pipe capacity (F_GETPIPE_SZ): %d, PIPE_BUF: %d\n", fcntl(p[1], F_GETPIPE_SZ), PIPE_BUF);
	int s[2]; int v; socklen_t l = sizeof v;
	socketpair(AF_UNIX, SOCK_STREAM, 0, s); getsockopt(s[0], SOL_SOCKET, SO_SNDBUF, &v, &l); printf("unix stream SO_SNDBUF: %d\n", v);
	printf("FD_SETSIZE: %d\n", FD_SETSIZE);
	struct rlimit r; getrlimit(RLIMIT_MSGQUEUE, &r); printf("RLIMIT_MSGQUEUE: %ld\n", (long)r.rlim_cur);
	getrlimit(RLIMIT_SIGPENDING, &r); printf("RLIMIT_SIGPENDING: %ld\n", (long)r.rlim_cur);

	/* message boundaries: three 10-byte writes, one 100-byte read */
	const char *ty[] = {"SOCK_STREAM", "SOCK_SEQPACKET", "SOCK_DGRAM"}; int t[] = {SOCK_STREAM, SOCK_SEQPACKET, SOCK_DGRAM};
	for (int i = 0; i < 3; i++) { int u[2]; char b[100]; socketpair(AF_UNIX, t[i], 0, u); for (int k = 0; k < 3; k++) write(u[0], "0123456789", 10);
		printf("%s: 3 writes of 10 bytes, first read(100) returns %zd\n", ty[i], read(u[1], b, 100)); }
	{ char b[100]; write(p[1], "0123456789", 10); write(p[1], "0123456789", 10); printf("pipe: 2 writes of 10, read(100) returns %zd\n", read(p[0], b, 100)); }

	/* standard vs real-time signals while blocked */
	signal(SIGUSR1, h1); signal(SIGRTMIN, h2);
	sigset_t m; sigemptyset(&m); sigaddset(&m, SIGUSR1); sigaddset(&m, SIGRTMIN); sigprocmask(SIG_BLOCK, &m, NULL);
	pid_t me = getpid(), c = fork();
	if (!c) { for (int i = 0; i < 1000; i++) { kill(me, SIGUSR1); union sigval sv = { .sival_int = i }; sigqueue(me, SIGRTMIN, sv); } _exit(0); }
	waitpid(c, NULL, 0); sigprocmask(SIG_UNBLOCK, &m, NULL);
	printf("sent 1000 SIGUSR1 and 1000 SIGRTMIN while blocked: handled %d SIGUSR1, %d SIGRTMIN\n", (int)usr1, (int)rt);

	/* fd passing: a memfd sent over a UNIX socket, mapped by the receiver; peer credentials */
	fflush(stdout); int u[2]; socketpair(AF_UNIX, SOCK_STREAM, 0, u);
	int mfd = memfd_create("ipc-demo", MFD_ALLOW_SEALING); ftruncate(mfd, 4096);
	char *w = mmap(0, 4096, PROT_READ | PROT_WRITE, MAP_SHARED, mfd, 0); strcpy(w, "hello through a memfd");
	fcntl(mfd, F_ADD_SEALS, F_SEAL_SHRINK | F_SEAL_GROW | F_SEAL_SEAL);
	char cbuf[CMSG_SPACE(sizeof(int))] = {0}; char one = 'x';
	struct iovec io = { &one, 1 }; struct msghdr mh = { .msg_iov = &io, .msg_iovlen = 1, .msg_control = cbuf, .msg_controllen = sizeof cbuf };
	struct cmsghdr *cm = CMSG_FIRSTHDR(&mh); cm->cmsg_level = SOL_SOCKET; cm->cmsg_type = SCM_RIGHTS; cm->cmsg_len = CMSG_LEN(sizeof(int)); memcpy(CMSG_DATA(cm), &mfd, sizeof(int));
	if (!fork()) {
		char cb2[CMSG_SPACE(sizeof(int))]; struct iovec io2 = { &one, 1 }; struct msghdr r2 = { .msg_iov = &io2, .msg_iovlen = 1, .msg_control = cb2, .msg_controllen = sizeof cb2 };
		recvmsg(u[1], &r2, 0); int got; memcpy(&got, CMSG_DATA(CMSG_FIRSTHDR(&r2)), sizeof got);
		struct ucred cr; socklen_t cl = sizeof cr; getsockopt(u[1], SOL_SOCKET, SO_PEERCRED, &cr, &cl);
		char *rd = mmap(0, 4096, PROT_READ, MAP_SHARED, got, 0);
		printf("receiver got fd %d (sender's was %d), seals 0x%x, peer is the sender: %s, uid %d, reads \"%s\"\n", got, mfd, fcntl(got, F_GET_SEALS), cr.pid == me ? "yes" : "no", cr.uid, rd);
		printf("ftruncate on the sealed memfd: %s\n", ftruncate(got, 8192) ? strerror(errno) : "ok"); fflush(stdout);
		_exit(0);
	}
	sendmsg(u[0], &mh, 0); wait(NULL);
	return 0;
}
