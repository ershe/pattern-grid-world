# Symmetry Engine Specification: The 9 Global Point Symmetries ($D_4$ Lattice)

This document defines the mathematical rules, coordinate transformations, detection precedence, and deterministic symmetry-breaking protocols for the 9 global point symmetries on an $N \times N$ right-triangle grid ($4 \le N \le 16$).

---

## 1. System Model & Cell State Representation

* **Grid Coordinates:** Zero-indexed $(r, c)$ where $r \in [0, N-1]$ (top-to-bottom) and $c \in [0, N-1]$ (left-to-right).
* **Completion Rule:** All $N^2$ cells must be filled before symmetry evaluation runs. Color is ignored by symmetry logic.
* **Cell States:** Each cell contains exactly one right-angled triangle occupying one of the four corners:
  * `TL` — Top-Left corner filled
  * `TR` — Top-Right corner filled
  * `BR` — Bottom-Right corner filled
  * `BL` — Bottom-Left corner filled

### Atomic Transformation Lookup Table

A grid $G$ is invariant under transformation $T$ if and only if for every cell $(r, c)$:
$$G[T_{\text{pos}}(r, c)] = T_{\text{orient}}(G[r, c])$$

| Transform | Code | Position Mapping $(r, c) \mapsto (r', c')$ | `TL` $\mapsto$ | `TR` $\mapsto$ | `BR` $\mapsto$ | `BL` $\mapsto$ | Fixed States on Axis/Center |
| :--- | :---: | :--- | :---: | :---: | :---: | :---: | :--- |
| **Vertical-Axis Reflection** | $R_V$ | $(r, N - 1 - c)$ | `TR` | `TL` | `BL` | `BR` | None (impossible on odd $N$) |
| **Horizontal-Axis Reflection** | $R_H$ | $(N - 1 - r, c)$ | `BL` | `BR` | `TR` | `TL` | None (impossible on odd $N$) |
| **Main-Diagonal Reflection** | $R_{MD}$ | $(c, r)$ | `TL` | `BL` | `BR` | `TR` | `TL`, `BR` on $r = c$ |
| **Anti-Diagonal Reflection** | $R_{AD}$ | $(N - 1 - c, N - 1 - r)$ | `BR` | `TR` | `TL` | `BL` | `TR`, `BL` on $r + c = N - 1$ |
| **2-Fold Rotation ($180^\circ$)** | $C_2$ | $(N - 1 - r, N - 1 - c)$ | `BR` | `BL` | `TL` | `TR` | None (impossible on odd $N$) |
| **4-Fold Rotation ($90^\circ$ CW)** | $C_4$ | $(c, N - 1 - r)$ | `TR` | `BR` | `BL` | `TL` | None (impossible on odd $N$) |

> **Odd Grid Constraint:** On odd-sized grids ($5 \times 5, 7 \times 7, \dots$), the center row, center column, or center cell maps onto itself. Because no corner triangle is invariant under $R_V$, $R_H$, $C_2$, or $C_4$, **only Main-Diagonal ($R_{MD}$) and Anti-Diagonal ($R_{AD}$) Reflectional Symmetries are achievable on odd grids.**

---

## 2. Essentials of the 9 Global Point Symmetries

The full symmetry group of a square ($D_4$) contains exactly **9 non-trivial subgroups**. To construct a grid with a target symmetry, fill only its **fundamental domain** (independent cells) and project those cells across the rest of the board using the required transforms.

### Tier 1: Maximal Symmetry (Order 8)

#### 1. Quad-Axis Reflectional Symmetry ($D_4$)
* **Definition:** Invariant under reflection across all 4 axes ($R_V, R_H, R_{MD}, R_{AD}$), which automatically satisfies $C_4$ and $C_2$.
* **Minimal Generator Check:** $R_V \land R_{MD}$ (or $C_4 \land R_V$).
* **Fundamental Domain:** One octant (an eighth of the grid, e.g., $0 \le r \le c < N/2$).
* **Diagonal Constraint:** Cells on the main diagonal ($r = c$) must be `TL` or `BR`; cells on the anti-diagonal ($r + c = N - 1$) must be `TR` or `BL`.
* **Valid Grid Sizes:** Even $N$ only.

---

### Tier 2: Intermediate Symmetries (Order 4)

#### 2. Orthogonal Dual-Axis Reflectional Symmetry ($D_2$, Orthogonal)
* **Definition:** Invariant under both vertical-axis and horizontal-axis reflections ($R_V \land R_H$). Automatically satisfies $C_2$.
* **Minimal Generator Check:** $R_V \land R_H$.
* **Fundamental Domain:** One quadrant (e.g., top-left: $0 \le r < N/2,\ 0 \le c < N/2$).
* **Valid Grid Sizes:** Even $N$ only.

#### 3. Diagonal Dual-Axis Reflectional Symmetry ($D_2$, Diagonal)
* **Definition:** Invariant under both main-diagonal and anti-diagonal reflections ($R_{MD} \land R_{AD}$). Automatically satisfies $C_2$.
* **Minimal Generator Check:** $R_{MD} \land R_{AD}$.
* **Fundamental Domain:** One triangular quadrant bounded by both diagonals (e.g., top triangle: $r \le c$ and $r + c \le N - 1$).
* **Diagonal Constraint:** Main-diagonal cells ($r = c$) must be `TL` or `BR`; anti-diagonal cells ($r + c = N - 1$) must be `TR` or `BL`.
* **Valid Grid Sizes:** Even $N$ only.

#### 4. 4-Fold Rotational Symmetry ($C_4$)
* **Definition:** Invariant under $90^\circ$ ($180^\circ$, and $270^\circ$) rotation about the grid center.
* **Minimal Generator Check:** $C_4$ (automatically guarantees $C_2$ and $270^\circ$).
* **Fundamental Domain:** One quadrant (e.g., top-left: $0 \le r < N/2,\ 0 \le c < N/2$), rotated $90^\circ$, $180^\circ$, and $270^\circ$ into the other three quadrants.
* **Valid Grid Sizes:** Even $N$ only.

---

### Tier 3: Base Symmetries (Order 2)

#### 5. 2-Fold Rotational Symmetry ($C_2$)
* **Definition:** Invariant under $180^\circ$ rotation (central inversion) about the grid center.
* **Minimal Generator Check:** $C_2$.
* **Fundamental Domain:** Any **$C_2$-pair-free half** of the grid—i.e., a subset containing exactly one representative from every antipodal pair $(r, c) \leftrightarrow (N - 1 - r, N - 1 - c)$, such as the top half ($0 \le r < N/2$) or the left half ($0 \le c < N/2$). *(Opposite quadrants such as top-left + bottom-right are invalid because they contain both cells of each pair.)*
* **Valid Grid Sizes:** Even $N$ only.

#### 6. Vertical-Axis Reflectional Symmetry ($D_1$, Vertical)
* **Definition:** Invariant under mirror reflection across the vertical center axis (left half mirrors right half).
* **Minimal Generator Check:** $R_V$.
* **Fundamental Domain:** Left half ($0 \le c < N/2$).
* **Valid Grid Sizes:** Even $N$ only.

#### 7. Horizontal-Axis Reflectional Symmetry ($D_1$, Horizontal)
* **Definition:** Invariant under mirror reflection across the horizontal center axis (top half mirrors bottom half).
* **Minimal Generator Check:** $R_H$.
* **Fundamental Domain:** Top half ($0 \le r < N/2$).
* **Valid Grid Sizes:** Even $N$ only.

#### 8. Main-Diagonal Reflectional Symmetry ($D_1$, Main Diagonal)
* **Definition:** Invariant under mirror reflection across the top-left to bottom-right diagonal.
* **Minimal Generator Check:** $R_{MD}$.
* **Fundamental Domain:** Upper-right triangle including the diagonal ($r \le c$).
* **Diagonal Constraint:** Cells on $r = c$ must be `TL` or `BR`.
* **Valid Grid Sizes:** Even and Odd $N$.

#### 9. Anti-Diagonal Reflectional Symmetry ($D_1$, Anti-Diagonal)
* **Definition:** Invariant under mirror reflection across the top-right to bottom-left diagonal.
* **Minimal Generator Check:** $R_{AD}$.
* **Fundamental Domain:** Upper-left triangle including the anti-diagonal ($r + c \le N - 1$).
* **Diagonal Constraint:** Cells on $r + c = N - 1$ must be `TR` or `BL`.
* **Valid Grid Sizes:** Even and Odd $N$.

---

## 3. Subgroup Inclusion Lattice & Evaluation Precedence

Higher-tier symmetries mathematically contain lower-tier symmetries as subgroups. Detection logic must evaluate from **Tier 1 $\rightarrow$ Tier 2 $\rightarrow$ Tier 3** and return the highest matching group:

```text
                       [1] Quad-Axis (D4)
                     /         |          \
                    /          |           \
  [2] Orthogonal D2      [4] 4-Fold (C4)    [3] Diagonal D2
     /    |    \               |             /     |     \
    /     |     \              |            /      |      \
[6] R_V  [7] R_H  \-----> [5] 2-Fold (C2) <----/ [8] R_MD [9] R_AD
```

---

## 4. Systematic Symmetry-Breaking Protocol (Avoiding Unintended Triggers)

Because of group closure in $D_4$, combining any two symmetries outside a target subgroup forces an upgrade to a higher tier (e.g., $R_V + R_{MD} \implies D_4$). Conversely, you only need to break a target's **minimal supergroups** to guarantee an exact match.

### Exact Isolation Matrix

To generate or verify a grid that triggers **ONLY** the target pattern (and no higher point symmetry):

| Target Pattern | Must Satisfy | Must Break (Minimal Exclusion Set) | Why This Guarantees Exact Isolation |
| :--- | :--- | :--- | :--- |
| **1. Quad-Axis ($D_4$)** | $R_V \land R_{MD}$ | *None (point symmetries)* | Top of the $D_4$ lattice; no higher point symmetry exists. |
| **2. Orthogonal Dual-Axis** | $R_V \land R_H$ | $\neg R_{MD}$ | Breaking $R_{MD}$ blocks $D_4$ (and automatically breaks $R_{AD}$ and $C_4$). |
| **3. Diagonal Dual-Axis** | $R_{MD} \land R_{AD}$ | $\neg R_V$ | Breaking $R_V$ blocks $D_4$ (and automatically breaks $R_H$ and $C_4$). |
| **4. 4-Fold Rotational ($C_4$)** | $C_4$ | $\neg R_V$ | $C_4$ + any reflection generates $D_4$; breaking $R_V$ blocks all 4 reflections. |
| **5. 2-Fold Rotational ($C_2$)** | $C_2$ | $\neg R_V \land \neg R_{MD} \land \neg C_4$ | $C_2$ sits directly below 3 supergroups ($D_2$-Orth, $D_2$-Diag, $C_4$); all 3 must be broken. |
| **6. Vertical-Axis ($R_V$)** | $R_V$ | $\neg R_H$ | $D_2$-Orth is the sole minimal supergroup; breaking $R_H$ blocks $C_2, C_4, R_{MD}, R_{AD}, D_4$. |
| **7. Horizontal-Axis ($R_H$)** | $R_H$ | $\neg R_V$ | $D_2$-Orth is the sole minimal supergroup; breaking $R_V$ blocks $C_2, C_4, R_{MD}, R_{AD}, D_4$. |
| **8. Main-Diagonal ($R_{MD}$)** | $R_{MD}$ | $\neg R_{AD}$ | $D_2$-Diag is the sole minimal supergroup; breaking $R_{AD}$ blocks $C_2, C_4, R_V, R_H, D_4$. |
| **9. Anti-Diagonal ($R_{AD}$)** | $R_{AD}$ | $\neg R_{MD}$ | $D_2$-Diag is the sole minimal supergroup; breaking $R_{MD}$ blocks $C_2, C_4, R_V, R_H, D_4$. |

---

### Deterministic Orbit-Safe Perturbation Algorithm

Cell $(0, 1)$ lies strictly inside the fundamental domain of all 9 patterns on every grid $N \ge 4$, has no diagonal constraints, and never shares a $G_{\text{target}}$-orbit with any of its possible forbidden transforms: $R_V(0,1) = (0, N-2)$, $R_H(0,1) = (N-1, 1)$, $R_{MD}(0,1) = (1, 0)$, $R_{AD}(0,1) = (N-2, N-1)$, or $C_4(0,1) = (1, N-1)$.

To guarantee a generated grid triggers **only** $G_{\text{target}}$ in $O(1)$ without retry loops:

1. **Generate Base Grid:** Populate the fundamental domain of $G_{\text{target}}$ (restricting $r = c$ cells to `{TL, BR}` if $R_{MD} \in G_{\text{target}}$, and $r + c = N - 1$ cells to `{TR, BL}` if $R_{AD} \in G_{\text{target}}$) and project across the grid via $G_{\text{target}}$.
2. **Check Exclusion Set:** Evaluate each transform $T \in \text{ExclusionSet}(G_{\text{target}})$. If all evaluate to `false`, proceed to the $2 \times 2$ guardrail.
3. **Single-Step Witness Break at $(0, 1)$:**
   * Collect the set of forbidden orientations $F$ at $(0, 1)$—one for each transform $T \in \text{ExclusionSet}(G_{\text{target}})$:
     $$F = \{\, T_{\text{orient}}^{-1}\!\left(G[T_{\text{pos}}(0, 1)]\right) \mid T \in \text{ExclusionSet}(G_{\text{target}}) \,\}$$
     *(Note: $T_{\text{orient}}^{-1} = T_{\text{orient}}$ for all reflections; for $C_4$, $C_4^{-1}$ is $90^\circ$ CCW: `TL`$\mapsto$`BL`, `BL`$\mapsto$`BR`, `BR`$\mapsto$`TR`, `TR`$\mapsto$`TL`.)*
   * Because $|F| \le 3$ and there are 4 triangle orientations, $\{\texttt{TL}, \texttt{TR}, \texttt{BR}, \texttt{BL}\} \setminus F$ is **guaranteed non-empty**.
   * Set $G[0, 1]$ to any orientation in $\{\texttt{TL}, \texttt{TR}, \texttt{BR}, \texttt{BL}\} \setminus F$ and propagate that change **only** across the $G_{\text{target}}$-orbit of $(0, 1)$.
4. **Result:** Every $T \in \text{ExclusionSet}(G_{\text{target}})$ is now guaranteed `false` while $G_{\text{target}}$ remains intact.

---

### Guardrail: Avoiding Accidental 2×2 Periodic Translational Symmetry

On even grids ($N \ge 4$), any of the 9 point symmetries can overlap with $2 \times 2$ periodic translational symmetry.

* **Detection Check (with Explicit Non-Triviality Constraint):** A grid triggers $2 \times 2$ periodicity if and only if:
  1. $G[r, c] = G[r \bmod 2, c \bmod 2]$ for all $(r, c)$, **AND**
  2. The $2 \times 2$ fundamental unit cell contains **$\ge 2$ distinct triangle orientations**.
  *(Implementation note: Condition 2 is an intentional domain rule—not a pure mathematical requirement of periodicity—used to exclude trivial $1 \times 1$ uniform grids from being classified as $2 \times 2$ periodic. Keep this check explicit in both detection and generation logic.)*
* **Disjoint Witness Cell:** Use corner cell **$(0, 0)$**—never $(0, 1)$. On all even $N \ge 4$, the full $D_4$-orbit of $(0, 0)$ is strictly the four corners $\{(0,0), (0,N-1), (N-1,0), (N-1,N-1)\}$, which never touches $(0, 1)$, never touches any of $(0, 1)$'s point-symmetry witnesses, and never touches $(2, 0)$.
* **How to Break:** If the grid satisfies the $2 \times 2$ detection check after step 4:
  * If $R_{MD} \in G_{\text{target}}$ (i.e., $D_4$, Diagonal $D_2$, or Main-Diagonal), flip $G[0, 0]$ between its two valid fixed states (`TL` $\leftrightarrow$ `BR`) so that $G[0, 0] \neq G[2, 0]$.
  * Otherwise, set $G[0, 0]$ to any orientation $\neq G[2, 0]$.
  * Propagate the change **only** across the $G_{\text{target}}$-orbit of $(0, 0)$.
