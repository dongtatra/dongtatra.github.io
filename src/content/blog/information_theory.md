---
title: 'Information Theory: From Bits to the Shannon Limit'
description: 'A practical tour of information theory for engineers: entropy, source coding and the limits of compression, mutual information and cross-entropy, channel capacity, channel coding from Hamming (7,4) to LDPC, Shannon channel capacity and the Shannon–Hartley formula checked against real Wi-Fi rates, MIMO channel capacity with water-filling, and rate–distortion theory.'
pubDate: 'Nov 29 2026'
heroImage: '../../assets/hero/information_theory.jpg'
category: 'Mathematics'
---

### Overview

---

In 1948 Claude Shannon published *A Mathematical Theory of Communication* and answered two questions that sound like engineering folklore but turn out to have exact answers:

1. **How small can a message be made?** Every source has an *entropy*, a number of bits per symbol below which no lossless compressor can go.
2. **How fast can data be sent through a noisy channel?** Every channel has a *capacity*. Below it, errors can be made as rare as you like with the right code. Above it, they cannot.

Almost everything in a modern radio, a ZIP file or a language model's training loop is an engineering approximation of those two limits. This post builds the ideas from the ground up, with a worked example in each section:

| Section | The question it answers |
|---|---|
| [Entropy](#entropy) | How much uncertainty, in bits, does a source have? |
| [Source Coding](#source-coding) | How far can data be compressed without loss? |
| [Mutual Information](#mutual-information) | How much does one signal tell you about another? |
| [Channel Capacity](#channel-capacity) | What is the highest reliable rate through a noisy channel? |
| [Channel Coding](#channel-coding) | How do real codes get close to that rate? |
| [Shannon Channel Capacity](#shannon-channel-capacity) | What is the limit for a radio link with bandwidth $B$ and noise? |
| [MIMO Channel Capacity](#mimo-channel-capacity) | What do extra antennas buy? |
| [Rate–Distortion Theory](#rate-distortion-theory) | How few bits are needed if some error is acceptable? |

---

The maths needs nothing beyond logarithms and probabilities. If you want the radio side first, see [Wi-Fi Overview](/blog/wifi-overview/) and [MIMO](/blog/mimo/).

---

### Information Is Surprise

---

Shannon's first move was to separate *information* from *meaning*. A message carries information because the receiver did not know it in advance. A rare event tells you more than a common one, so the information content of an outcome $x$ with probability $p(x)$ is defined as

$$
I(x) = -\log_2 p(x) = \log_2 \frac{1}{p(x)} \quad \text{bits}
$$

| Event | Probability | Information |
|---|---|---|
| A fair coin lands heads | 1/2 | 1 bit |
| A fair die shows 6 | 1/6 | 2.58 bits |
| One card drawn is the ace of spades | 1/52 | 5.70 bits |
| The sun rises tomorrow | ≈ 1 | ≈ 0 bits |

---

The logarithm is not arbitrary. It is the only function that makes information from **independent** events add up: two coin flips have probability $1/4$ and carry $1 + 1 = 2$ bits. The base only sets the unit: base 2 gives **bits**, base $e$ gives **nats** (1 nat ≈ 1.443 bits), which is what machine learning frameworks use internally.

---

### Entropy

---

The **entropy** of a random variable $X$ is the information you expect to receive, averaged over all outcomes:

$$
H(X) = -\sum_x p(x) \log_2 p(x)
$$

Entropy measures uncertainty. A fair die has $\log_2 6 = 2.58$ bits; a loaded die that shows 6 half the time has less, because you can guess its outcome better.

For a variable with only two outcomes, probability $p$ and $1-p$, entropy becomes the **binary entropy function**:

$$
H_2(p) = -p \log_2 p - (1 - p) \log_2 (1 - p)
$$

![Binary entropy H2(p) peaks at 1 bit for p = 0.5, and the capacity of a binary symmetric channel is 1 − H2(p)](../../assets/img/information_theory/binary_entropy.png)

A coin that lands heads 90% of the time has $H_2(0.9) = 0.47$ bits per flip. The dashed curve, $1 - H_2(p)$, will come back as the capacity of a noisy channel.

---

#### Properties worth knowing

---

| Property | Formula | Meaning |
|---|---|---|
| Bounds | $0 \le H(X) \le \log_2 \lvert\mathcal{X}\rvert$ | Zero when one outcome is certain; maximum when all $\lvert\mathcal{X}\rvert$ outcomes are equally likely |
| Joint entropy | $H(X, Y) = -\sum p(x, y) \log_2 p(x, y)$ | Uncertainty about the pair |
| Conditional entropy | $H(Y \mid X) = -\sum p(x, y) \log_2 p(y \mid x)$ | Uncertainty left in $Y$ once $X$ is known |
| Chain rule | $H(X, Y) = H(X) + H(Y \mid X)$ | Learn $X$, then learn what is left of $Y$ |
| Conditioning helps | $H(Y \mid X) \le H(Y)$ | On average, knowing more never increases uncertainty |
| Independence | $H(X, Y) = H(X) + H(Y)$ | Only when $X$ and $Y$ are independent |

---

#### Why entropy is "the number of bits": typical sequences

---

The deepest reason entropy matters is the **asymptotic equipartition property (AEP)**. Draw $n$ independent symbols from a source with entropy $H$. As $n$ grows, almost all the probability concentrates on about $2^{nH}$ **typical sequences**, each with probability close to $2^{-nH}$. Everything else is so unlikely it can be ignored.

Take 100 flips of the 90%-heads coin. There are $2^{100}$ possible sequences, but almost every sequence you will actually see has about 90 heads, and there are only about $2^{100 \times 0.47} = 2^{47}$ of those. Give each typical sequence a 47-bit index and you have compressed 100 flips into 47 bits. That is the source coding theorem in one paragraph, and the same counting argument proves the channel coding theorem later.

---

#### How much information is in English?

---

| Model of English | Entropy per letter |
|---|---|
| 26 letters, all equally likely | $\log_2 26 = 4.70$ bits |
| Single-letter frequencies (e is common, z is rare) | about 4.1 bits |
| Using the previous few letters as context | about 2 to 3 bits |
| Shannon's human-prediction experiments (long context) | about 0.6 to 1.3 bits |

---

Each row uses more knowledge of the language, and the uncertainty about the next letter falls. That gap between 4.7 bits and about 1 bit is the **redundancy** of English, and it is exactly what a compressor or a language model exploits.

A few lines of Python estimate the byte-level entropy of a file, counting each byte on its own (no context):

```python
import math, sys
from collections import Counter

data = open(sys.argv[1], "rb").read()
counts = Counter(data)
n = len(data)
h = -sum(c / n * math.log2(c / n) for c in counts.values())
print(f"{h:.3f} bits/byte  (max 8.000)")
```

A text file typically reports 4 to 5 bits per byte, a compiled binary 5 to 6.5, and a `.zip`, `.jpg` or encrypted file very close to 8.000. A value near 8 means the bytes already look random: there is no structure left for a compressor to find.

---

### Source Coding

---

Source coding is lossless compression: represent the output of a source with as few bits as possible, so that it can be recovered exactly.

---

#### Prefix codes and the Kraft inequality

---

Each symbol gets a binary codeword. To decode a stream without separators, no codeword may be the prefix of another (a **prefix code**). Codeword lengths $\ell_i$ for a prefix code exist if and only if they satisfy the **Kraft inequality**:

$$
\sum_i 2^{-\ell_i} \le 1
$$

Think of each codeword as claiming a share $2^{-\ell}$ of a budget of 1: a 1-bit codeword uses half of all possible bit strings, a 3-bit codeword one eighth. Short codewords are expensive, so they should go to the symbols that occur most often. The ideal length is $\ell_i = -\log_2 p_i$, which is exactly the information content of the symbol.

---

#### Huffman codes

---

David Huffman's 1952 algorithm builds the optimal prefix code for known probabilities: repeatedly merge the two least likely symbols into one node, until one node remains, then read each symbol's code off the path from the root.

![Huffman tree for five symbols with probabilities 0.4, 0.2, 0.2, 0.1 and 0.1, giving codes 0, 100, 101, 110 and 111](../../assets/img/information_theory/huffman_tree.png)

<figure class="explainer" data-explainer="huffman"></figure>

For the five symbols above:

* **Fixed-length code:** 5 symbols need $\lceil \log_2 5 \rceil = 3$ bits each.
* **Huffman code:** $0.4 \cdot 1 + 0.6 \cdot 3 = 2.2$ bits per symbol on average, 27% smaller. Kraft check: $2^{-1} + 4 \cdot 2^{-3} = 1$.
* **Entropy:** $H = 0.4 \log_2 \tfrac{1}{0.4} + 2 \cdot 0.2 \log_2 \tfrac{1}{0.2} + 2 \cdot 0.1 \log_2 \tfrac{1}{0.1} = 2.12$ bits.

The Huffman code is within 0.08 bit of the entropy. That remaining gap exists because codeword lengths must be whole numbers of bits.

---

#### The source coding theorem

---

Shannon proved that entropy is a hard floor. For any uniquely decodable code with average length $L$,

$$
H(X) \le L < H(X) + 1
$$

where the upper bound is achieved by Huffman coding. Coding blocks of $n$ symbols together spreads that one wasted bit over $n$ symbols, so the average per symbol approaches $H(X)$ as closely as you like.

| Method | How it approaches entropy | Used in |
|---|---|---|
| Huffman | Optimal whole-bit code per symbol | DEFLATE (ZIP, gzip, PNG), JPEG, MP3 |
| Arithmetic coding | Encodes a whole message as one number in $[0, 1)$, effectively fractional bits per symbol | H.264/H.265 (CABAC), JPEG 2000 |
| Asymmetric numeral systems (ANS) | Arithmetic-coding efficiency at Huffman speed | zstd, LZFSE, JPEG XL |
| Lempel–Ziv (LZ77, LZ78, LZW) | Learns repeated strings on the fly, with no prior model; approaches the entropy rate for long inputs | gzip, zstd, GIF |

---

Two consequences matter in practice:

* **No compressor shrinks everything.** There are $2^n$ files of $n$ bits but fewer than $2^n$ shorter ones, so any compressor that shrinks some inputs must grow others. Compression works only because real data is not random.
* **Compression is modelling.** A coder can only spend $-\log_2 p(x)$ bits on a symbol if it knows $p(x)$. Better predictions mean fewer bits, which is why the best text compressors today are driven by neural language models.

---

### Mutual Information

---

Mutual information measures how much knowing one variable reduces uncertainty about another:

$$
I(X; Y) = H(X) - H(X \mid Y) = H(Y) - H(Y \mid X) = H(X) + H(Y) - H(X, Y)
$$

The quantities fit together like areas in a diagram:

![Venn-style diagram: H(X) and H(Y) overlap in I(X;Y), with H(X|Y) and H(Y|X) as the remaining parts and H(X,Y) as the whole](../../assets/img/information_theory/entropy_venn.png)

Equivalently, mutual information is the KL divergence (defined below) between the joint distribution and the product of the marginals:

$$
I(X; Y) = \sum_{x, y} p(x, y) \log_2 \frac{p(x, y)}{p(x)\, p(y)}
$$

It is symmetric, never negative, and zero exactly when $X$ and $Y$ are independent.

---

#### Worked example: does the umbrella tell you the weather?

---

It rains on 30% of days. On rainy days a colleague carries an umbrella 80% of the time; on dry days, 10% of the time. How much does seeing the umbrella tell you about the weather?

| | Umbrella | No umbrella | Total |
|---|---|---|---|
| Rain | 0.24 | 0.06 | 0.30 |
| Dry | 0.07 | 0.63 | 0.70 |
| Total | 0.31 | 0.69 | 1 |

---

* **Before looking:** $H(W) = H_2(0.3) = 0.881$ bits.
* **After seeing an umbrella:** $P(\text{rain} \mid \text{umbrella}) = 0.24 / 0.31 = 0.77$, so the remaining uncertainty is $H_2(0.77) = 0.771$ bits.
* **After seeing no umbrella:** $P(\text{rain} \mid \text{none}) = 0.06 / 0.69 = 0.087$, leaving $H_2(0.087) = 0.426$ bits.
* **On average:** $H(W \mid U) = 0.31 \times 0.771 + 0.69 \times 0.426 = 0.533$ bits.

So $I(W; U) = 0.881 - 0.533 = 0.348$ bits: the umbrella removes about 40% of your uncertainty about the weather. A radio channel is the same picture with $X$ = what was sent and $Y$ = what arrived.

---

#### Data processing inequality

---

If $X \to Y \to Z$ form a chain (for example, transmitted bits, received signal, decoded bits), then

$$
I(X; Z) \le I(X; Y)
$$

Processing can only lose information. No amount of clever post-processing at a receiver recovers information that the channel destroyed, and every hard decision (rounding a soft value to 0 or 1) throws some away. That is why modern receivers pass **soft information** to the decoder.

---

#### KL divergence and cross-entropy

---

Suppose the true distribution is $p$ but your code (or model) assumes $q$. The average number of bits you then spend is the **cross-entropy**:

$$
H(p, q) = -\sum_x p(x) \log_2 q(x) = H(p) + D_{\mathrm{KL}}(p \,\|\, q)
$$

The extra term is the **Kullback–Leibler divergence**:

$$
D_{\mathrm{KL}}(p \,\|\, q) = \sum_x p(x) \log_2 \frac{p(x)}{q(x)} \ \ge 0
$$

It is the price, in bits per symbol, of believing $q$ when the truth is $p$. It is zero only when $q = p$, and it is not symmetric, so it is a divergence rather than a distance.

This is exactly the loss used to train a language model, as in the [LLM study guide](/blog/llm/). At each position the model outputs a distribution $q$ over the next token, and the training loss is the cross-entropy against the token that actually came next. Since $H(p)$ is fixed by the data, **minimising cross-entropy is minimising the KL divergence** between the model and the language. A loss of 2.2 nats per token is $2.2 \times 1.443 = 3.2$ bits per token, and its exponential, the **perplexity** $e^{2.2} \approx 9$, means the model is as uncertain as a uniform choice among 9 tokens. A model with lower loss is literally a better compressor: arithmetic coding driven by its predictions would store the text in about that many bits per token.

---

### Channel Capacity

---

A **channel** takes an input $X$ and produces an output $Y$ according to transition probabilities $p(y \mid x)$. The channel is fixed by physics; the only thing the sender controls is the input distribution $p(x)$. The **capacity** is the most mutual information that any input distribution can get through:

$$
C = \max_{p(x)} I(X; Y) \quad \text{bits per channel use}
$$

Capacity is a property of the channel alone, not of any particular code or modulation.

---

#### Two textbook channels

---

![Binary symmetric channel with crossover probability p, and binary erasure channel with erasure probability epsilon](../../assets/img/information_theory/channels.png)

* **Binary symmetric channel (BSC):** each bit is flipped with probability $p$, and the receiver cannot tell which ones. This models a hard-decision demodulator in a noisy radio.
* **Binary erasure channel (BEC):** each bit either arrives correctly or is marked as lost, with probability $\varepsilon$. This models a packet network where a checksum discards damaged packets.

Watch both channels at work, and drag the slider to change the noise:

<figure class="explainer" data-explainer="channel"></figure>

For the BSC the capacity follows in three lines:

$$
I(X; Y) = H(Y) - H(Y \mid X) = H(Y) - H_2(p) \le 1 - H_2(p)
$$

$H(Y \mid X) = H_2(p)$ whatever is sent, because the noise flips each bit with probability $p$ independently of the input. $H(Y)$ is at most 1 bit, and it reaches 1 when the input is uniform. So $C_{\text{BSC}} = 1 - H_2(p)$. The same reasoning gives $C_{\text{BEC}} = 1 - \varepsilon$.

| Channel | Capacity | At 10% damage |
|---|---|---|
| Noiseless, $M$ symbols | $\log_2 M$ | n/a |
| Binary erasure | $1 - \varepsilon$ | 0.90 bit per use |
| Binary symmetric | $1 - H_2(p)$ | 0.53 bit per use |
| BSC with $p = 0.5$ | 0 | output independent of input |

---

An error you know about (an erasure) is much cheaper than one you do not. For channels without a neat closed form, the **Blahut–Arimoto algorithm** computes capacity numerically by alternately optimising the input distribution and the posterior.

---

#### The noisy channel coding theorem

---

Shannon's central result: for any rate $R < C$ there exist codes whose error probability goes to zero as the block length grows; for any $R > C$, the error probability stays bounded away from zero, whatever the code.

The proof is the typical-sequence argument again. A block of $n$ channel outputs has about $2^{nH(Y)}$ typical values, and each input codeword spreads into a "noise ball" of about $2^{nH(Y \mid X)}$ of them. The number of codewords whose balls do not overlap, and can therefore be told apart, is about

$$
\frac{2^{nH(Y)}}{2^{nH(Y \mid X)}} = 2^{n I(X; Y)}
$$

which means up to $I(X; Y)$ bits per channel use, maximised to $C$.

This was a shock. Before 1948, engineers assumed that reducing errors meant reducing the rate, all the way to zero. Shannon showed that a noisy channel has a fixed, positive rate at which communication is **essentially perfect**. The proof uses random codes and very long blocks, so it shows such codes exist without saying how to build or decode them. That is the job of channel coding.

---

### Channel Coding

---

Channel coding adds structured redundancy so that the receiver can detect and correct errors. A code maps $k$ data bits to $n$ coded bits; its **rate** is $R = k / n$.

---

#### Repetition: the naive approach

---

Send every bit three times and take a majority vote. On a BSC with $p = 0.1$, a decoded bit is wrong only if two or three copies flip:

$$
P_e = 3p^2(1 - p) + p^3 = 0.028
$$

The error rate drops from 10% to 2.8%, but the rate drops to 1/3. More repetitions push errors lower and the rate towards zero. Capacity says we should be able to send at 0.53 bit per use with errors as rare as we like, so repetition is far from optimal.

---

#### Hamming distance and linear codes

---

The **Hamming distance** between two codewords is the number of positions where they differ. If every pair of codewords is at least $d_{\min}$ apart, the code can

* **detect** up to $d_{\min} - 1$ errors, and
* **correct** up to $t = \lfloor (d_{\min} - 1) / 2 \rfloor$ errors, by picking the nearest codeword.

Most practical codes are **linear**: the sum (XOR) of two codewords is another codeword. A linear code is defined by a **parity-check matrix** $\mathbf{H}$: a word $\mathbf{c}$ is a codeword if and only if $\mathbf{H}\mathbf{c}^{T} = \mathbf{0}$. For a received word $\mathbf{r} = \mathbf{c} + \mathbf{e}$, the **syndrome** $\mathbf{s} = \mathbf{H}\mathbf{r}^{T} = \mathbf{H}\mathbf{e}^{T}$ depends only on the error pattern, not on which codeword was sent.

---

#### Hamming (7,4): correcting one error cheaply

---

Richard Hamming's 1950 code protects 4 data bits with 3 parity bits, giving $d_{\min} = 3$ and $t = 1$. Its parity-check matrix has the binary numbers 1 to 7 as columns:

$$
\mathbf{H} =
\begin{bmatrix}
0 & 0 & 0 & 1 & 1 & 1 & 1 \\
0 & 1 & 1 & 0 & 0 & 1 & 1 \\
1 & 0 & 1 & 0 & 1 & 0 & 1
\end{bmatrix}
$$

So a single error in position $i$ produces a syndrome equal to column $i$, which is the binary number $i$. The same code drawn as three parity circles:

![Hamming (7,4) as three parity circles: a single flipped bit makes exactly the circles containing it fail, which identifies its position](../../assets/img/information_theory/hamming74.png)

<figure class="explainer" data-explainer="hamming"></figure>

In the example, data `1011` becomes codeword `0110011`; noise flips position 6 to give `0110001`. The syndrome is $\mathbf{H}\mathbf{r}^{T} = (1, 1, 0)^{T}$, binary 6, so the decoder flips bit 6 back. Hamming (7,4) is also a **perfect code**: its $2^4 = 16$ codewords, each with the 7 words one flip away, fill all $16 \times 8 = 128 = 2^7$ possible words exactly.

| Code | Rate | Corrects | Block error rate at p = 0.01 |
|---|---|---|---|
| No coding (4 bits) | 1 | nothing | $1 - 0.99^4 = 3.9\%$ |
| Repetition ×3 (4 bits) | 0.33 | 1 error per bit | about 0.12% |
| Hamming (7,4) | 0.57 | 1 error per block | about 0.20% |

---

Hamming gets almost the reliability of triple repetition at 70% more throughput. The same syndrome idea is how ECC memory corrects single-bit errors (usually with an extended Hamming code over 64 data bits).

---

#### Modern codes: getting close to capacity

---

| Code family | Idea | Where you meet it |
|---|---|---|
| Convolutional + Viterbi | Each output depends on a sliding window of input bits; decode by the most likely path | Wi-Fi BCC, GSM, satellite links |
| Reed–Solomon | Works on bytes; corrects bursts | CDs, QR codes, DVB, RAID-6 |
| Turbo codes (1993) | Two simple encoders plus an interleaver, decoded iteratively | 3G and 4G LTE data |
| LDPC (Gallager 1962, rediscovered 1990s) | Sparse parity-check matrix, decoded by passing beliefs along a graph | Wi-Fi 4 onwards, 5G NR data, DVB-S2, 10GBASE-T |
| Polar codes (2009) | Split a channel into very good and very bad sub-channels; send data only on the good ones | 5G NR control channels |

---

Turbo and LDPC codes were the breakthrough: with long blocks and soft-decision iterative decoding, they operate within a fraction of a dB of the Shannon limit. The improvement is measured as **coding gain**, the reduction in $E_b/N_0$ needed for a target error rate. Uncoded BPSK needs about 9.6 dB for a bit error rate of $10^{-5}$; QPSK with a long rate-1/2 LDPC code (the same 1 bit/s/Hz) needs about 1.5 dB, a gain of about 8 dB, or more than six times less transmit power. In Wi-Fi, LDPC is optional in 802.11n and 802.11ac but required in Wi-Fi 6 and Wi-Fi 7 for wide channels and the highest MCS, which is part of why 1024-QAM and 4096-QAM are usable at all.

---

### Shannon Channel Capacity

---

The channels above were discrete. A radio link carries continuous signals with additive noise, and its capacity is the result most people mean by "Shannon's limit".

---

#### The Gaussian channel

---

Model each received sample as $Y = X + N$, where the noise $N$ is Gaussian with power $N$ and the transmitter is limited to average power $P$. Two facts give the answer:

1. Among all distributions with a given power, the **Gaussian has the largest differential entropy**, $h = \tfrac{1}{2} \log_2 (2\pi e \sigma^2)$.
2. $I(X; Y) = h(Y) - h(Y \mid X) = h(Y) - h(N)$, because once $X$ is known, the only uncertainty left in $Y$ is the noise.

$Y$ has power $P + N$, so $h(Y) \le \tfrac{1}{2} \log_2 \big(2\pi e (P + N)\big)$, with equality for a Gaussian input. Subtracting $h(N)$:

$$
C = \frac{1}{2} \log_2\!\left(1 + \frac{P}{N}\right) \quad \text{bits per real sample}
$$

---

#### The Shannon–Hartley formula

---

A signal of bandwidth $B$ hertz can carry $2B$ independent real samples per second (the Nyquist rate). Multiplying gives the **Shannon–Hartley** formula:

$$
C = B \log_2\!\left(1 + \frac{S}{N}\right) \quad \text{bits per second}
$$

where $S/N$ is the signal-to-noise ratio as a linear ratio, not in dB. This one formula explains the main levers of every radio standard:

* **Bandwidth gives linear gains.** Doubling $B$ doubles $C$, which is why Wi-Fi went from 20 MHz to 40, 80, 160 and now 320 MHz channels.
* **Power gives logarithmic gains.** At high SNR, each doubling of signal power (+3 dB) adds only one bit per second per hertz.
* **SNR sets the modulation.** Bits per symbol cannot exceed $\log_2(1 + S/N)$, so 1024-QAM (10 bits per symbol) needs an SNR of at least 30 dB in theory and more in practice.

---

#### Worked example: a 20 MHz Wi-Fi channel

---

At an SNR of 25 dB, $S/N = 10^{2.5} \approx 316$, so

$$
C = 20 \times 10^6 \times \log_2(317) \approx 20\ \text{MHz} \times 8.3 \approx 166\ \text{Mb/s}
$$

for one spatial stream. A real Wi-Fi 6 link at 25 dB runs around MCS 6 (64-QAM, rate 3/4) at 77 Mb/s, a bit under half the bound. Plotting every MCS against the Shannon curve shows the pattern:

![Spectral efficiency vs SNR: the Shannon limit log2(1 + SNR) above the staircase of Wi-Fi 6 and Wi-Fi 7 MCS rates for one stream at 20 MHz](../../assets/img/information_theory/shannon_wifi.png)

The staircase follows the shape of the curve, about 4 dB per extra bit per hertz against Shannon's 3 dB, but sits well below it. The gap is not wasted cleverness. It is:

* **Overhead:** pilot subcarriers, guard bands, the guard interval and preambles carry no user data.
* **Coding:** practical block lengths are a few thousand bits, not infinite, and real decoders are not ideal.
* **Margin:** the SNR thresholds include room for fading, phase noise and imperfect channel estimates, so links do not fall over at the first fluctuation.

The [Wi-Fi Topology Visualizer](/wifi-topology/) on this site uses the same SNR-to-MCS table to predict link rates on a floor plan.

---

#### Power versus bandwidth: the Eb/N0 view

---

Engineers often compare schemes by the energy per bit $E_b$ relative to the noise density $N_0$, because that removes the bandwidth from the comparison. With spectral efficiency $\eta = R / B$ bits per second per hertz, the SNR is $S/N = \eta\, E_b / N_0$, and the capacity condition $\eta \le \log_2(1 + \eta\, E_b/N_0)$ becomes

$$
\frac{E_b}{N_0} \ \ge\ \frac{2^{\eta} - 1}{\eta}
$$

![The Shannon bound in the Eb/N0 versus spectral efficiency plane, with uncoded BPSK, QPSK, 16-QAM and 64-QAM to the right and an LDPC-coded point close to the bound](../../assets/img/information_theory/ebn0_plane.png)

| Spectral efficiency η | Minimum $E_b/N_0$ |
|---|---|
| → 0 (unlimited bandwidth) | $\ln 2 = -1.59$ dB |
| 1 bit/s/Hz | 0 dB |
| 2 bit/s/Hz | 1.76 dB |
| 4 bit/s/Hz | 5.74 dB |
| 6 bit/s/Hz | 10.2 dB |

---

Two regimes appear:

* **Power-limited** (η well below 1): extra bandwidth buys a lot of energy saving. Deep-space probes and low-power IoT links live here, with turbo and LDPC codes operating within 1 to 2 dB of the −1.59 dB floor. No code, modulation or antenna trick can send a bit with less energy than that relative to the noise.
* **Bandwidth-limited** (η above about 2): every extra bit/s/Hz costs a large step in energy. Wi-Fi, cable and fibre systems live here, using dense QAM and long codes.

---

### MIMO Channel Capacity

---

With $N_t$ transmit and $N_r$ receive antennas, the received vector is

$$
\mathbf{y} = \mathbf{H}\mathbf{x} + \mathbf{n}
$$

where $\mathbf{H}$ is the $N_r \times N_t$ matrix of complex gains between every pair of antennas. The question is how much the extra antennas add to capacity.

---

#### Parallel channels from the SVD

---

Any matrix has a singular value decomposition $\mathbf{H} = \mathbf{U}\boldsymbol{\Sigma}\mathbf{V}^{*}$. If the transmitter precodes with $\mathbf{V}$ and the receiver combines with $\mathbf{U}^{*}$, the MIMO channel splits into independent scalar channels

$$
\tilde{y}_i = \sigma_i\, \tilde{x}_i + \tilde{n}_i, \qquad i = 1, \dots, \operatorname{rank}(\mathbf{H})
$$

each with power gain $\lambda_i = \sigma_i^2$, the eigenvalues of $\mathbf{H}\mathbf{H}^{*}$. Capacity is the sum of the Shannon capacities of these **eigen-channels**. With the total power split equally across the transmit antennas:

$$
C = \log_2 \det\!\left(\mathbf{I} + \frac{\mathrm{SNR}}{N_t}\, \mathbf{H}\mathbf{H}^{*}\right) = \sum_{i} \log_2\!\left(1 + \frac{\mathrm{SNR}}{N_t}\, \lambda_i\right) \quad \text{bit/s/Hz}
$$

---

#### Worked example: a 2×2 link at 20 dB

---

Take a fixed real channel

$$
\mathbf{H} = \begin{bmatrix} 1 & 0.5 \\ 0.2 & 0.8 \end{bmatrix},
\qquad
\mathbf{H}\mathbf{H}^{T} = \begin{bmatrix} 1.25 & 0.60 \\ 0.60 & 0.68 \end{bmatrix}
$$

whose eigenvalues are $\lambda_1 = 1.63$ and $\lambda_2 = 0.30$. At SNR = 20 dB (100), each antenna gets half the power:

$$
C = \log_2(1 + 50 \times 1.63) + \log_2(1 + 50 \times 0.30) = 6.37 + 4.00 = 10.4\ \text{bit/s/Hz}
$$

A single-antenna link with unit gain at the same SNR gives $\log_2 101 = 6.66$ bit/s/Hz. The second eigen-channel is weaker, but it still adds 4 bits per hertz: about 56% more capacity from the same total power.

---

#### Capacity grows with the number of antennas

---

In a rich scattering environment, modelled as i.i.d. Rayleigh fading, $\mathbf{H}$ has up to $\min(N_t, N_r)$ strong eigenvalues. Averaging the capacity over many random channels gives:

![Average MIMO capacity versus SNR for 1×1, 2×2 and 4×4 i.i.d. Rayleigh channels, showing capacity growing roughly in proportion to the number of antennas](../../assets/img/information_theory/mimo_capacity.png)

At high SNR the capacity behaves like

$$
C \approx \min(N_t, N_r)\, \log_2 \mathrm{SNR} + \text{constant}
$$

so each extra pair of antennas adds another full $\log_2 \mathrm{SNR}$, roughly another stream's worth of capacity. The slope $\min(N_t, N_r)$ is the **multiplexing gain**. Compare a single antenna, where doubling the power only adds one bit per hertz. That is the information-theoretic reason behind spatial streams in Wi-Fi and massive MIMO in 5G, covered from the radio side in [MIMO](/blog/mimo/).

---

#### Water-filling: when the transmitter knows the channel

---

If the transmitter knows $\mathbf{H}$ (in Wi-Fi, from channel sounding with NDP frames before beamforming), it can do better than equal power. The optimal allocation is **water-filling**:

$$
P_i = \left(\mu - \frac{N_0}{\lambda_i}\right)^{+}, \qquad \sum_i P_i = P
$$

Picture each eigen-channel as a vessel whose floor is at height $N_0 / \lambda_i$ (high for weak channels), then pour the total power in like water until it reaches a common level $\mu$. Strong channels get more power; channels whose floor is above the water level get none.

![Water-filling over three eigen-channels with gains 2, 1 and 0.25: the two strong channels receive power 1.75 and 1.25, the weak channel none, giving 3.34 bit/s/Hz against 2.91 for equal power](../../assets/img/information_theory/waterfilling.png)

<figure class="explainer" data-explainer="waterfill"></figure>

Water-filling matters most at **low SNR**, where power is scarce. For the 2×2 example above at 0 dB, equal power gives 1.06 bit/s/Hz, while putting all the power on the strong eigen-channel gives $\log_2(1 + 1.63) = 1.39$ bit/s/Hz, 31% more. At 20 dB the two strategies differ by less than 0.01 bit/s/Hz, which is why equal power is a reasonable default at high SNR.

---

#### What limits MIMO in practice

---

* **Correlation:** antennas too close together, or a strong line-of-sight path, make the columns of $\mathbf{H}$ similar. The small eigenvalues collapse and the extra streams disappear.
* **Rank:** a "keyhole" (for example, a single doorway between rooms) can make $\mathbf{H}$ nearly rank one even with many antennas at each end.
* **Channel knowledge:** precoding needs accurate, fresh channel estimates. Sounding costs airtime and goes stale as people and devices move.
* **Device limits:** Wi-Fi 6 and Wi-Fi 7 define up to 8 spatial streams, but phones usually have 2 antennas, so a single client rarely uses more than 2 streams. Multi-user MIMO serves several clients at once to use the rest.

---

### Rate–Distortion Theory

---

Images, audio and video do not need exact reconstruction. Rate–distortion theory is the lossy counterpart of source coding: given a distortion measure $d(x, \hat{x})$ and an allowed average distortion $D$, what is the fewest bits per sample needed?

$$
R(D) = \min_{p(\hat{x} \mid x)\,:\ \mathbb{E}[d(X, \hat{X})] \le D} I(X; \hat{X})
$$

The minimum is over all ways of producing the reconstruction $\hat{X}$ from $X$ that keep the distortion within $D$. $R(D)$ falls as $D$ grows: at $D = 0$ (for a discrete source) it equals the entropy $H(X)$, and it reaches zero when the distortion allowed is as large as just guessing.

![Rate–distortion curves for a Gaussian source, R = ½ log2(σ²/D), and a fair binary source with bit-error distortion, R = 1 − H2(D)](../../assets/img/information_theory/rate_distortion.png)

---

#### Two closed forms

---

| Source | Distortion | $R(D)$ |
|---|---|---|
| Binary, $P(1) = p$ | Fraction of bits wrong (Hamming) | $H_2(p) - H_2(D)$ for $D \le \min(p, 1 - p)$ |
| Gaussian, variance $\sigma^2$ | Mean squared error | $\tfrac{1}{2} \log_2 (\sigma^2 / D)$ for $D \le \sigma^2$ |

---

* **Binary example:** for a fair binary source, accepting 10% bit errors needs only $1 - H_2(0.1) = 0.53$ bits per source bit, almost half.
* **Gaussian example:** a sensor reading reconstructed to 30 dB signal-to-distortion ratio needs $D = \sigma^2 / 1000$, so $R = \tfrac{1}{2} \log_2 1000 = 4.98$ bits per sample.

Turn the Gaussian formula around and every extra bit cuts the distortion by a factor of 4, which is $10 \log_{10} 4 = 6.02$ dB. That is the familiar "6 dB per bit" rule for ADCs: a 16-bit converter has about 96 dB of dynamic range.

---

#### Reverse water-filling and transform coding

---

For several independent Gaussian components with variances $\sigma_i^2$ (for example, the DCT coefficients of an image block), the optimal bit allocation is **reverse water-filling**: choose a level $\theta$ and give each component distortion $D_i = \min(\theta, \sigma_i^2)$, with rate

$$
R_i = \frac{1}{2} \log_2 \frac{\sigma_i^2}{D_i}
$$

Components with variance below $\theta$ get **zero bits**: they are simply dropped. That is what JPEG, AAC, H.264 and their successors do: transform the signal so that energy collects in a few components, spend bits on those, and quantise the rest to zero.

---

#### Source–channel separation

---

Shannon's last big result ties everything together. A source can be sent over a channel and reconstructed with distortion $D$ if and only if

$$
R(D) \le C
$$

(per source sample, with the channel uses matched to the samples). And it can be done **optimally in two separate steps**: compress to $R(D)$ bits with a source code, then protect those bits with a channel code at a rate below $C$. This **separation theorem** is why the internet can treat a video codec and a Wi-Fi PHY as independent layers. It holds for long blocks; for very short delays or broadcast to receivers with different SNRs, joint source–channel designs can still win.

---

### Where It Shows Up

---

| Field | Information theory idea |
|---|---|
| Wi-Fi and cellular | Shannon–Hartley sets the rate ceiling; LDPC and polar codes approach it; MIMO adds parallel streams; link adaptation picks the MCS from SNR |
| Networking | Erasure codes (Reed–Solomon, fountain codes) recover lost packets without retransmission |
| Storage | ECC memory, RAID-6 parity and SSD LDPC codes; DEFLATE and zstd compression |
| Media | Rate–distortion and transform coding in JPEG, AAC, H.264/H.265, AV1 |
| Machine learning | Cross-entropy loss, KL divergence in variational methods, perplexity, decision-tree information gain |
| Security | Entropy of passwords and keys; a perfect cipher (one-time pad) needs a key with as much entropy as the message |

---

### Summary

---

1. **Entropy** is average surprise, $H(X) = -\sum p \log_2 p$, and by the AEP it counts how many bits a source really needs.
2. **Source coding** cannot beat entropy; Huffman, arithmetic, ANS and Lempel–Ziv approach it, and random data cannot be compressed.
3. **Mutual information** measures what one variable reveals about another; processing never increases it, and cross-entropy = entropy + KL divergence is the loss behind language models.
4. **Channel capacity**, $C = \max I(X; Y)$, is the highest rate at which errors can be made arbitrarily rare: $1 - H_2(p)$ for a BSC, $1 - \varepsilon$ for a BEC.
5. **Channel coding** closes the gap: Hamming showed the idea, and LDPC, turbo and polar codes now operate within a fraction of a dB of capacity.
6. **Shannon channel capacity**, $C = B \log_2(1 + S/N)$, scales linearly with bandwidth and logarithmically with power, with an absolute floor of $E_b/N_0 = -1.59$ dB; real Wi-Fi runs a few dB below the curve.
7. **MIMO channel capacity** grows with $\min(N_t, N_r)$: the channel splits into parallel eigen-channels, and water-filling puts power where it helps most.
8. **Rate–distortion theory** gives the bits needed for a given quality, $\tfrac{1}{2}\log_2(\sigma^2/D)$ for a Gaussian, and the separation theorem lets compression and channel coding be designed independently.

---

### Further Reading

---

* Claude E. Shannon, "A Mathematical Theory of Communication", *Bell System Technical Journal*, 1948. Still readable, and the first half needs little background.
* Thomas M. Cover and Joy A. Thomas, *Elements of Information Theory*, 2nd edition. The standard textbook, covering every section of this post.
* David J. C. MacKay, *Information Theory, Inference, and Learning Algorithms*. Free to read online from the author's site, with excellent chapters on modern codes.
* David Tse and Pramod Viswanath, *Fundamentals of Wireless Communication*. Capacity of fading and MIMO channels from an engineer's point of view.
* Emre Telatar, "Capacity of Multi-antenna Gaussian Channels", *European Transactions on Telecommunications*, 1999. The paper behind the MIMO capacity formula.
* Tom Richardson and Rüdiger Urbanke, *Modern Coding Theory*. The reference for LDPC codes and iterative decoding.
