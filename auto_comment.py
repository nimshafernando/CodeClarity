


def calculate_total(numbers):
    """Sum all numbers in the list"""
    result = 0
    for num in numbers:
        result += num
    return result

price = 100
discount_percentage = 20

def calculate_discounted_price(price, discount_percentage):
    """Calculate the discounted price based on the original price and discount percentage"""
    discount_amount = (price * discount_percentage) / 100
    discounted_price = price - discount_amount
    return discounted_price