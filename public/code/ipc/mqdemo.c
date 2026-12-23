// POSIX message queue priorities, the /dev/mqueue view, and abort() with a SIGABRT handler that returns.
// build: gcc -O2 -o mqdemo mqdemo.c
#include <fcntl.h>
#include <mqueue.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>
#include <sys/wait.h>
static void h(int s) { (void)s; if (write(1, "SIGABRT handler ran and returned\n", 33) < 0) _exit(2); }
int main(void) {
	struct mq_attr a = { .mq_maxmsg = 10, .mq_msgsize = 128 };
	mqd_t q = mq_open("/blog-demo", O_RDWR | O_CREAT, 0600, &a);
	mq_send(q, "low", 3, 1); mq_send(q, "high", 4, 7); mq_send(q, "low2", 4, 1);
	if (system("echo '$ cat /dev/mqueue/blog-demo'; cat /dev/mqueue/blog-demo; ls -l /dev/mqueue/blog-demo") != 0) fprintf(stderr, "listing /dev/mqueue failed\n");
	char b[128]; unsigned p;
	for (int i = 0; i < 3; i++) { ssize_t n = mq_receive(q, b, sizeof b, &p); printf("received \"%.*s\" priority %u\n", (int)n, b, p); }
	mq_close(q); mq_unlink("/blog-demo");
	fflush(stdout);
	if (!fork()) { signal(SIGABRT, h); abort(); }
	int st; wait(&st); printf("child: %s %d\n", WIFSIGNALED(st) ? "killed by signal" : "exited", WIFSIGNALED(st) ? WTERMSIG(st) : WEXITSTATUS(st));
	return 0;
}
