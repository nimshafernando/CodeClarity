
#Calculate the total of a list of numbers


# Cadaddas
def calculate_savings(income, expenses):
    """Calculate savings by subtracting expenses from income"""
    result = 0
    for num in expenses:
        result += num
    savings = income - result
    return savings



def calculate_total(numbers):
    """Sum all numbers in the list"""
    result = 0
    for num in numbers:
        result += num
    return result


# Example usage 
dataqe = [10, 20, 30, 40]
total123 = calculate_total(dataqe)
print(f"Total: {total123}")


#